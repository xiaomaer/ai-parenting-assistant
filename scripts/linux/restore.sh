#!/usr/bin/env bash
set -euo pipefail
umask 077

if [[ $# != 5 ]]; then
  printf '%s\n' '用法 restore.sh <已解密的副本目录> <当前独立记录文件> <独立记录密钥文件> <固定数据库镜像> <固定应用镜像>' >&2
  exit 1
fi
snapshot=$1
journal=$2
key=$3
db_image=$4
app_image=$5
for image in "$db_image" "$app_image"; do
  [[ "$image" =~ ^([[:alnum:]_.:/-]+@)?sha256:[a-f0-9]{64}$ ]] || {
    printf '%s\n' '恢复需要固定的兼容镜像' >&2
    exit 1
  }
done

# 只校验本流程生成的固定文件，拒绝清单中的任意外部路径。
(
  cd -- "$snapshot"
  files=(parenting.dump manifest)
  if [[ -f library.tar ]]; then files+=(library.tar); fi
  sha256sum "${files[@]}" | cmp -s - SHA256SUMS
) || {
  printf '%s\n' '备份转储或版本清单未通过校验' >&2
  exit 1
}
[[ -f "$journal" && -f "$key" ]] || {
  printf '%s\n' '当前删除记录或独立密钥不可用' >&2
  exit 1
}
key="$(realpath -- "$key")"
journal_copy="$(realpath "$(mktemp -d)")"
trap 'rm -rf -- "$journal_copy"' EXIT
install -m 0600 -- "$journal" "$journal_copy/journal"

started="$(date +%s)"
recovery="$(docker run -d --pull=never --network none \
  --label parenting.purpose=isolated-recovery \
  -e POSTGRES_DB=parenting_recovery -e POSTGRES_HOST_AUTH_METHOD=trust \
  --health-cmd='pg_isready -h 127.0.0.1 -U postgres -d parenting_recovery' \
  --health-interval=2s --health-timeout=2s --health-retries=20 \
  "$db_image" -c listen_addresses=127.0.0.1)"
printf '隔离恢复容器 %s\n' "$recovery"

for ((attempt=0; attempt<30; attempt++)); do
  if [[ "$(docker inspect --format '{{.State.Health.Status}}' "$recovery")" = healthy ]]; then
    break
  fi
  sleep 2
done
[[ "$(docker inspect --format '{{.State.Health.Status}}' "$recovery")" = healthy ]]
docker exec -i "$recovery" pg_restore -w --single-transaction \
  --no-owner --no-privileges -U postgres -d parenting_recovery < "$snapshot/parenting.dump"

has_library="$(docker exec "$recovery" psql -XAtw -U postgres -d parenting_recovery -v ON_ERROR_STOP=1 \
  -c "SELECT to_regclass('public.kb_sources') IS NOT NULL")"
if [[ "$has_library" = t ]]; then
  [[ -f "$snapshot/library.tar" ]] || {
    printf '%s\n' '缺少知识库原件归档，请保持恢复环境隔离' >&2
    exit 1
  }
  library_copy="$(mktemp -d)"
  tar -xf "$snapshot/library.tar" --no-same-owner --no-same-permissions -C "$library_copy"
  printf '私有快照隔离目录 %s，核对后再启用\n' "$library_copy"
  docker exec "$recovery" psql -XAtw -U postgres -d parenting_recovery -v ON_ERROR_STOP=1 \
    -c "SELECT coalesce(hash, ''), coalesce(snapshot, '') FROM kb_sources
        WHERE snapshot IS NOT NULL OR hash IS NOT NULL OR status IN ('ready', 'internal')" |
  while IFS='|' read -r digest name; do
    [[ "$name" =~ ^[0-9a-f-]{36}$ && "$digest" =~ ^[0-9a-f]{64}$ ]]
    [[ -f "$library_copy/$name" && ! -L "$library_copy/$name" ]]
    checksum="$(sha256sum "$library_copy/$name")"
    [[ "${checksum%% *}" = "$digest" ]] || {
      printf '%s\n' '知识库原件与数据库哈希不符，请保持恢复环境隔离' >&2
      exit 1
    }
  done
fi

docker run --rm -i --pull=never --read-only --network "container:$recovery" \
  --user "$(id -u):$(id -g)" \
  --mount "type=bind,src=$journal_copy,dst=/run/recovery" \
  --mount "type=bind,src=$key,dst=/run/secrets/recovery_key,readonly" \
  -e DATABASE_URL=postgresql://postgres@127.0.0.1/parenting \
  -e RECOVERY_DATABASE_URL=postgresql://postgres@127.0.0.1/parenting_recovery \
  -e ACCOUNT_RECOVERY_JOURNAL=/run/recovery/journal \
  -e ACCOUNT_RECOVERY_KEY_FILE=/run/secrets/recovery_key \
  "$app_image" node dist/data-deletions/recovery-cli.js replay parenting_recovery

sed -n '/^backup_started_utc=/p; /^backup_completed_utc=/p' "$snapshot/manifest"
printf '恢复和重放耗时 %s 秒，容器保持隔离，等待业务核对\n' "$(($(date +%s) - started))"
