# T20 / T21 Linux 交付

使用 GitHub Actions 的 API 和 Web 镜像时，见[Linux 双镜像部署清单](./linux-images/README.md)，含已联测的 Compose 和 Nginx 示例。

Linux 使用独立 PostgreSQL 卷、固定镜像和同源 HTTPS。组合镜像由应用容器提供静态文件与 `/api`，双镜像由 Web 容器提供静态文件。仓库包含基础 Compose、已确认复用的 Nginx HTTPS 入口、迁移与兼容回退、定时加密备份和隔离恢复。本轮交付仓库改动和隔离演练。目标域名、访问网段、镜像架构、异机存储及保留期按实际环境确认。 [技术设计](../技术设计.md#14-本地启动与-linux-部署设计) · [OpenSpec 任务](../../openspec/changes/deliver-linux-deployment/tasks.md)

## GitHub Actions 镜像发布

推送 `main` 会构建并检查两个 `linux/amd64` 镜像，然后发布到 GHCR。工作流进入默认分支后，也可以从 GitHub Actions 手动选择分支触发。两端共用 `sha-<短提交>-<运行编号>-<尝试次数>` 标签。运行摘要提供两个完整的 `镜像名@sha256:…`，部署时使用同一次运行的两个引用。 [发布工作流](../../.github/workflows/linux-delivery.yml) · [GHCR 权限和可见性](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)

| 镜像 | 产物及接入 |
| --- | --- |
| `ghcr.io/xiaomaer/ai-parenting-assistant-api` | Fastify 监听 `3000`，镜像包含显式迁移和恢复命令。 |
| `ghcr.io/xiaomaer/ai-parenting-assistant-web` | 非 root Nginx 监听 `8080`，提供 Vite 静态资源与页面深链接。 |

分开接入时，由现有 HTTPS 站点将 `/api` 和 `/api/*` 原样转发给后端，其余页面及静态请求交给前端，两端对浏览器共用同一个 origin。将两个镜像引用分别填为 `PARENTING_APP_IMAGE` 和 `PARENTING_WEB_IMAGE`。分离部署通过 `maintain.sh` 的 `--split` 加载[双镜像覆盖文件](../../compose.linux.split.yaml)，给 API 服务清空 `FRONTEND_DIST_DIR`，并使用 `PARENTING_WEB_IMAGE` 配置 Web 服务。以下基础 Compose 单镜像流程使用 Dockerfile 的默认 `runtime` 目标，须将 `PARENTING_APP_IMAGE` 换成相应的组合镜像。

本机已构建并检查 `api`、`web` 和默认 `runtime` 的 amd64 镜像，实测 API 空库迁移与就绪、前端深链接与静态缓存，以及两个镜像推送到隔离仓库后按 digest 读取清单。实际 GHCR 首次发布由工作流进入 `main` 后执行。

## 首次启动

1. 在目标主机安装 Docker Engine 和 Compose。按目标架构构建应用镜像，取得 PostgreSQL 17 / pgvector 镜像。记录仓库 digest 和架构。离线传输可以用 `docker save` / `docker load`，比对完整镜像 ID 后使用 `sha256:…`。发布/回退使用的镜像应事先拉取或导入。
2. 在主机上建立私有运维目录 `/srv/parenting-operations`（权限 `0700`）和受保护的 `/etc/parenting`。将 [Compose 模板](../../.env.linux.example) 与 [运行模板](../../.env.linux.runtime.example) 分别复制为 `/etc/parenting/compose.env` 与 `/etc/parenting/runtime.env`。使用独立域名及固定代理 IP，将该 IP 排除在入口网络的动态地址池之外。确认防火墙和 Docker 端口发布都符合访问范围。
3. 在模板所指定的私有密钥目录（宿主机权限 `0700`）创建 `db-admin-password`、`db-app-password`、`db-migration-password`、`auth-secret`、`recovery-key`。每个文件分别用 `openssl rand -hex 32` 生成，文件权限需要允许对应容器中的非 root 进程读取，例如目录由维护者独占、容器挂载的文件用 `0444`。把恢复记录目录挂在可信的独立存储上，权限 `0700`，归容器 UID/GID `1000:1000`；记录密钥单独保管。Linux 绝对路径填入模板，恢复存储缺失时不要用空目录替代。 [Compose 密钥](https://docs.docker.com/compose/how-tos/use-secrets/)
4. 在项目目录执行下列命令。第一条运维命令用于**首次空卷**；迁移已有环境时使用后续发布流程。空卷初始化给管理员、DDL 和业务身份分配独立权限。已有容器数据卷不要直接搬入 Linux，迁移数据需要先走隔离恢复。

```bash
linux() {
  docker compose --env-file /etc/parenting/compose.env -f compose.linux.yaml "$@"
}
linux config -q
scripts/linux/maintain.sh /etc/parenting/compose.env /srv/parenting-operations migrate
linux run --rm --no-deps app node dist/data-deletions/recovery-cli.js init
linux up -d --wait app
```

公开注册关闭。维护者在权限为 `0600` 的临时文件中准备 `email`、`name`、`password` JSON，通过标准输入建号，随后删除临时文件。已有账号遇到冲突时保留现有账号及密码。

```bash
linux run --rm -T --no-deps app node dist/auth/create-account.js < /path/to/private-account.json
```

进入试用前先创建登记后的基线备份，完成隔离恢复。

## 真实运行配置

[Linux 运行模板](../../.env.linux.runtime.example)启用 `MODEL_MODE=remote`、上下文摘要、天气和知识库。按项目权限在服务器填写 `CHAT_API_KEY`、`EMBEDDING_API_KEY` 及对应项目别名。模板使用已验证的 Google 聊天、768 维向量和无重排阈值，按实际额度调整应用侧上限。选择其他模型时核对天气的工具调用与摘要的结构化输出能力。 [模型配置与能力](./T05T06三组模型配置.md)

需要用后台维护知识库时，在已登录状态从 `/api/me` 获取账号 ID，填入 `KNOWLEDGE_ADMIN_ACCOUNT_IDS`，然后进入 `/admin/knowledge` 导入已准入资料并建立索引。空库需要先准备资料与索引才能检索到依据。 [个人知识库管理后台](./T04T05个人知识库管理后台.md#配置与启用)

修改 `runtime.env` 后，用既有的 Compose 文件组合执行 `up -d --force-recreate --wait app` 载入变量。仅做隔离入口演练时，可临时设置 `MODEL_MODE=fixture`，同时关闭知识库、天气和摘要开关。

## HTTPS 入口与排查

复用已有 Nginx 的 HTTPS `server` 块、证书和续期流程。`PARENTING_HTTPS_ORIGIN` 填该站点的 HTTPS origin，域名带非标准端口时一并填写。将 [站点配置片段](../../scripts/linux/nginx-parenting.conf) 放在该站点的 HTTPS `server` 块内，合并既有根路径处理，随后使用 `nginx -t` 检查并经原流程重载。配置保留 `/api` 原路径和多条 `Set-Cookie`，由入口覆盖转发头，关闭 SSE 缓冲、压缩、缓存和上游重试。 [Nginx 代理指令](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)

| 现有 Nginx 位置 | 应用接入 | 代理信任与发布 |
| --- | --- | --- |
| 同机宿主进程 | 在基础文件后叠加 `-f compose.linux.nginx-host.yaml`，应用仅绑定宿主机 `127.0.0.1:3300`。配置片段使用此回环地址。 | 确认容器内看到的实际连接地址，通常为 `edge` 网桥网关。将该单个 IP 写入 `PARENTING_TRUSTED_PROXY`，发布与回退命令加 `--nginx-host`。回环映射适用于可信单机环境。 |
| 同机容器 | 基础 Compose 无应用端口映射。将 Nginx 接入该项目的 `edge` 网络，片段中的 `proxy_pass` 改为 `http://app:3000`。 | 为 Nginx 持久配置同一固定 IP 并排除在动态池之外，填入 `PARENTING_TRUSTED_PROXY`。发布与回退使用基础文件。应用重建后按原流程校验并重载该 Nginx，以刷新上游名称解析。 |

宿主进程接入使用 Docker Engine 28.0.0 或更新版本，并从其他主机复核回环端口不可达。首次启动应用使用下列命令，重载 Nginx 前通过合并配置检查回环绑定。 [Docker 端口发布](https://docs.docker.com/engine/network/port-publishing/)

```bash
docker compose --env-file /etc/parenting/compose.env \
  -f compose.linux.yaml -f compose.linux.nginx-host.yaml config -q
docker compose --env-file /etc/parenting/compose.env \
  -f compose.linux.yaml -f compose.linux.nginx-host.yaml up -d --wait app
```

发布前检查容器状态、`/api/health/live` 和 `/api/health/ready`。就绪 503 时核对数据库状态和迁移；应用拒绝启动时检查独立记录的挂载、权限和检查点。网络检查确认数据库只在数据网络，应用至多映射到宿主机回环，公网入口由既有 Nginx 管理。HTTPS 验收应覆盖 Secure Cookie、来源与登录保护、API JSON 404、客户端分批读取、心跳、断线、取消、登出及停止应用。失败或断网后先读已有 run 状态。

## 发布和兼容回退

维护者准备同一 Compose 项目、目录和凭据的候选及上一版配置文件，两者应用镜像指向不同的已核对 digest。发布前在隔离库验证候选迁移与上一版的 schema、恢复记录格式兼容性，并在现有 Nginx 上将本站点切到维护状态或限制到运维来源。

```bash
scripts/linux/maintain.sh /etc/parenting/compose.env /srv/parenting-operations release
```

发布依次锁定运维目录、停止应用、验证发布前转储、运行一次性迁移、启动并等待就绪。任一步失败后按错误排查并继续保留维护状态。空卷首次启动使用上文 `migrate`，它不执行现有环境的备份。运维目录与定时备份共用。宿主进程 Nginx 接入时，给 `release` 和 `rollback` 追加 `--nginx-host`。数据库镜像变化另行评审。应用就绪后，经受限入口做登录、来源、写入、SSE 和取消冒烟，再恢复原访问范围。

确认旧版本兼容后，用上一版环境文件执行以下命令并复查上述冒烟。回退应用保留已提交的迁移与数据卷。涉及不兼容 schema 时，先保全现场并确认可接受的数据损失窗口，再从校验过的副本走独立恢复。

```bash
scripts/linux/maintain.sh /etc/parenting/previous.env /srv/parenting-operations rollback
```

## 备份与定时任务

手动备份可执行下列命令。运维目录中的快照含 `parenting.dump`、版本及时间 `manifest`、`SHA256SUMS`。时间取自转储前后的 UTC 时间窗，选取可恢复点时以开始时间作为保守下界。在保留期确认前人工检查磁盘占用，保留仍覆盖任何可用快照的独立删除记录。 [PostgreSQL 转储工具](https://www.postgresql.org/docs/17/app-pgrestore.html)

```bash
scripts/linux/maintain.sh /etc/parenting/compose.env /srv/parenting-operations backup
```

定时备份的参考入口使用 `age` 公钥加密，再写入事先挂载的异机存储并回读比对密文。将解密私钥留在独立恢复位置。可使用已有的发布脚本，脚本接收快照目录并在完成加密、异机写入和回读验证后返回成功。 [age 用法](https://github.com/FiloSottile/age#usage)

在 `/etc/parenting/backup.env` 配置以下值，目录须为专用的受控挂载点。systemd 单元示例以 `/opt/parenting` 为仓库根目录。路径不同先调整单元。调度按主机时区每天 03:00，错过后由 systemd 补跑。

```ini
PARENTING_PUBLISH_BACKUP=/opt/parenting/scripts/linux/publish-backup.sh
PARENTING_OFFSITE_MOUNT=/mnt/parenting-offsite
PARENTING_AGE_RECIPIENTS=/etc/parenting/backup-recipients
```

```bash
sudo install -m 0644 systemd/parenting-backup.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start parenting-backup.service
sudo systemctl enable --now parenting-backup.timer
systemctl list-timers parenting-backup.timer
journalctl -u parenting-backup.service
```

检查 `last-offsite-success` 是否推进，以及异机副本能否实际取回和解密。备份失败保留可读取的本机快照供诊断；异机成功记录只在发布脚本成功后更新。若进程被强制终止留下 `.maintenance-lock`，先确认定时任务和人工运维都已结束，再清理锁并重跑。

## 隔离恢复

从可信异机位置取回密文，核对来源，再在私有空目录解密、展开和验证。独立记录须从可信存储取当前完整副本，密钥从单独位置取得。仅持有较早的记录、存在未确认删除或记录无法鉴别时，保持隔离并按原恢复说明检查。 [独立记录与重放](./T21账号注销记录与独立恢复.md#用旧备份恢复)

```bash
umask 077
mkdir -m 0700 /srv/parenting-operations/restore-input
age -d -i /private/backup-identity /private/recovered-copy.tar.age |
  tar -xf - -C /srv/parenting-operations/restore-input parenting.dump manifest SHA256SUMS
scripts/linux/restore.sh /srv/parenting-operations/restore-input \
  /private/current-journal /private/recovery-key \
  "$PINNED_DB_IMAGE" "$COMPATIBLE_APP_IMAGE"
```

工具比对转储和版本清单校验值，建立无网络出口和发布端口的独立 PostgreSQL，使用事务恢复到 `parenting_recovery`。重放程序仅共享该容器的回环网络。维护者取得容器 ID 后核对被注销账号、单对象、知识撤下、旧会话失效、保留账号隔离及向量检索，并记录恢复点、耗时与结果。容器保留供核对。故障时也保持隔离；之后由维护者决定保留证据、移除演练容器及其匿名卷，或另行审批迁移业务数据与角色。

## 验收记录

2026-12-16 在本机 Linux/arm64 Docker 环境使用虚构数据完成仓库交付演练。Nginx 1.30.9 经测试证书实际处理 HTTPS，PostgreSQL 17.12 / pgvector 0.8.7 使用独立测试卷。

| 验收 | 隔离演练结果 |
| --- | --- |
| P03 / A07 | Secure、HttpOnly 和 SameSite Cookie、关闭公开注册、账号隔离、来源与 CSRF、转发头覆盖、深链接及 JSON 404 通过。容器入口的 app/db 无宿主机端口，宿主代理方式只绑定回环。重建容器后保留卷及账号。 |
| P04 | 一次替身回答经 Nginx 收到 10 个事件，首尾约 43 / 2078 毫秒。取消、断开、登出分别以 `USER_CANCELLED`、`DISCONNECTED`、`SESSION_ENDED` 终止。15.063 秒收到真实心跳。15.8 秒总预算场景在 15.047 秒收到心跳，于 15.828 秒以 `TIMEOUT` 终止。关闭修正后，发布中断以 `SERVER_SHUTDOWN` 结束，容器约 421 毫秒退出。启动后只存在原 run，结果为空。 |
| P05 | 空库迁移共 20 条，应用角色不可建库或执行 DDL。用缺少迁移入口的候选镜像模拟失败，确认应用保持停止。候选发布和兼容镜像回退后仍为 20 条迁移。 |
| P06 | 本机测试挂载上的 age 密文回读、解密与转储校验通过。快照时间为上海时间 16:34:56，从解密副本恢复和重放耗时 5 秒。已删除会话未回流，保留会话仍存在，旧登录会话归零。拒绝篡改转储，模拟传输失败时未更新异机成功标记。隔离库 pgvector 查询通过。 |

工程检查 `pnpm check` 通过，前端 69 项、后端 142 项。实际主机重启、公网证书续期或内网可信访问、systemd 定时执行及真实异机副本恢复属于后续环境验收。 [脱敏证据](../acceptance/T20T21-Linux隔离验收.json)
