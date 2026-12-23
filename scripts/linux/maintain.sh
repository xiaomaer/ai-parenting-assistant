#!/usr/bin/env bash
set -euo pipefail
umask 077

fail() {
  printf '%s\n' "$1" >&2
  exit 1
}

if [[ $# -lt 3 || $# -gt 4 || ( $# = 4 && "$4" != --nginx-host && "$4" != --split ) ]]; then
  fail '用法 maintain.sh <Compose 环境文件> <运维目录绝对路径> bootstrap|migrate|backup|scheduled-backup|release|rollback [--nginx-host|--split]'
fi

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/../.." && pwd -P)"
env_file=$1
state=$2
action=$3
compose_files=(-f "$root/compose.linux.yaml")
services=(app)
if [[ "${4:-}" = --split ]]; then
  compose_files+=(-f "$root/compose.linux.split.yaml")
  services+=(web)
elif [[ "${4:-}" = --nginx-host ]]; then
  compose_files+=(-f "$root/compose.linux.nginx-host.yaml")
fi
[[ -f "$env_file" && "$state" = /* && "$state" != / ]] || fail '请检查环境文件及私有运维目录'
mkdir -p -- "$state"
lock="$state/.maintenance-lock"
mkdir -- "$lock" || fail '无法取得运维锁，请检查是否已有作业运行'
staging=''
trap 'if [[ -n "$staging" ]]; then rm -rf -- "$staging"; fi; rm -f -- "$lock/last-offsite-success"; rmdir -- "$lock"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

compose() {
  docker compose --env-file "$env_file" "${compose_files[@]}" "$@"
}

validate_images() {
  local images image
  images="$(compose config --images "${services[@]}" db)"
  [[ -n "$images" ]] || fail '未找到 Linux 镜像配置'
  while IFS= read -r image; do
    [[ "$image" =~ ^([[:alnum:]_.:/-]+@)?sha256:[a-f0-9]{64}$ ]] ||
      fail '所有服务必须使用固定 digest 或离线镜像 ID'
  done <<< "$images"
  case "$action" in
    bootstrap|release|rollback)
      while IFS= read -r image; do
        if ! docker image inspect "$image" >/dev/null 2>&1; then
          [[ "$image" = *@sha256:* ]] || fail '离线镜像不存在，请先导入'
          docker pull "$image"
        fi
      done <<< "$images"
      ;;
  esac
}

db() {
  compose exec -T db "$@"
}

check_db_image() {
  local container expected actual
  container="$(compose ps --quiet db)"
  [[ -n "$container" ]] || fail '请先启动对应的 Linux 数据库'
  expected="$(docker image inspect --format '{{.Id}}' "$(compose config --images db)")"
  actual="$(docker inspect --format '{{.Image}}' "$container")"
  [[ "$actual" = "$expected" ]] || fail '运行中的数据库镜像与配置不同，请先核对数据库升级流程'
}

make_backup() {
  local started completed container app_id db_id label web_id=未启动
  check_db_image
  started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  label="$(date -u +%Y%m%dT%H%M%SZ)"
  staging="$(mktemp -d "$state/.backup-$label.XXXXXXXX")"
  container="$(compose ps --all --quiet app)"
  app_id=未启动
  if [[ -n "$container" ]]; then
    app_id="$(docker inspect --format '{{.Image}}' "$container")"
  fi
  if [[ "${#services[@]}" = 2 ]]; then
    container="$(compose ps --all --quiet web)"
    if [[ -n "$container" ]]; then
      web_id="$(docker inspect --format '{{.Image}}' "$container")"
    fi
  fi
  db_id="$(docker inspect --format '{{.Image}}' "$(compose ps --quiet db)")"

  db pg_dump -w -U parenting_admin -d parenting --format=custom > "$staging/parenting.dump"
  test -s "$staging/parenting.dump"
  db pg_restore --list < "$staging/parenting.dump" > /dev/null
  # 原件在数据行生效前已写入且不可变。先转储数据库，再从同一应用卷复制快照。
  compose run --rm -T --no-deps app tar -C /var/lib/parenting/library \
    --exclude='*.part' -cf - . > "$staging/library.tar"
  tar -tf "$staging/library.tar" > /dev/null
  completed="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  {
    printf 'backup_started_utc=%s\nbackup_completed_utc=%s\n' "$started" "$completed"
    printf 'source_database=parenting\napp_image_id=%s\ndb_image_id=%s\n' "$app_id" "$db_id"
    if [[ "${#services[@]}" = 2 ]]; then
      printf 'web_image_id=%s\n' "$web_id"
    fi
    db psql -XAtw -v ON_ERROR_STOP=1 -U parenting_admin -d parenting <<'SQL'
SELECT 'postgres=' || current_setting('server_version');
SELECT 'pgvector=' || extversion FROM pg_extension WHERE extname = 'vector';
SELECT 'migration_count=' || count(*) || ' migration_timestamp=' || max(created_at)
  FROM drizzle.__drizzle_migrations;
SELECT to_regclass('public.kb_sources') IS NOT NULL AS has_library \gset
\if :has_library
SELECT 'knowledge_source_count=' || count(*) FROM kb_sources;
SELECT 'knowledge_version_count=' || count(*) FROM kb_feature_versions;
\endif
SQL
  } > "$staging/manifest"
  (cd -- "$staging" && sha256sum parenting.dump manifest library.tar > SHA256SUMS)
  snapshot="$state/backup-${staging##*backup-}"
  mv -- "$staging" "$snapshot"
  staging=''
  printf '备份已校验 %s\n' "$snapshot"
}

start_app() {
  local service
  # API 就绪后再启动 Web，避免 Web 提前失败时 API 还未安装停止信号处理器。
  for service in "${services[@]}"; do
    if ! compose up -d --wait --wait-timeout 90 --no-deps --force-recreate "$service"; then
      compose stop "${services[@]}"
      fail "$service 未就绪，已请求停止应用"
    fi
  done
}

case "$action" in
  bootstrap)
    validate_images
    existing="$(compose ps --all --quiet db "${services[@]}")"
    [[ -z "$existing" ]] || fail '已有服务容器，请核对状态后使用 release'
    compose up -d --wait --no-recreate db
    check_db_image
    tables="$(db psql -XAtw -U parenting_admin -d parenting -v ON_ERROR_STOP=1 \
      -c "SELECT count(*) FROM pg_tables WHERE schemaname IN ('public', 'drizzle')")"
    [[ "$tables" = 0 ]] || fail '首次部署要求空库，已有数据请核对后使用 release'
    compose run --rm -T --no-deps migrate
    compose run --rm -T --no-deps app node dist/data-deletions/recovery-cli.js init
    start_app
    ;;
  migrate)
    validate_images
    compose stop "${services[@]}"
    compose up -d --wait --no-recreate db
    check_db_image
    compose run --rm --no-deps migrate
    ;;
  backup)
    validate_images
    make_backup
    ;;
  scheduled-backup)
    [[ "${PARENTING_PUBLISH_BACKUP:-}" = /* && -x "$PARENTING_PUBLISH_BACKUP" ]] ||
      fail '请配置可执行的异机加密发布入口'
    validate_images
    make_backup
    "$PARENTING_PUBLISH_BACKUP" "$snapshot"
    printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${snapshot##*/}" > "$lock/last-offsite-success"
    mv -- "$lock/last-offsite-success" "$state/last-offsite-success"
    ;;
  release)
    validate_images
    check_db_image
    compose stop "${services[@]}"
    make_backup
    compose run --rm --no-deps migrate
    start_app
    ;;
  rollback)
    validate_images
    check_db_image
    compose stop "${services[@]}"
    start_app
    ;;
  *) fail '未知运维操作' ;;
esac
