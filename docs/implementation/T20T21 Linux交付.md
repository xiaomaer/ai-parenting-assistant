# T20 / T21 Linux 交付

首次部署只需 [环境模板](../../.example.env) 和 [Compose 文件](../../docker-compose.yml)。在独立目录将模板复制为 `.env`，填写 `DB_PASSWORD` 后执行 `docker compose up -d`。bootstrap 首次生成登录密钥并迁移空库。应用和迁移共用普通库所有者 `parenting`，可修改本库表结构。数据库初始化后，内置 postgres 超级用户不接受密码登录。私有镜像需提前登录 GHCR。

## 存储与升级

所有相对路径都以 `docker-compose.yml` 所在目录为基准。首次启动会创建子目录。请使用专用目录，不要把其他应用的文件放在这些路径下。

| 宿主机 | 容器路径 | 用途 |
| --- | --- | --- |
| `./data/postgres` | `/var/lib/postgresql` | PostgreSQL 18 在其下的 `18/docker` 保存数据库 |
| `./data/auth` | `/var/lib/parenting/auth` | 登录密钥，应用只读 |
| `./data/library` | `/var/lib/parenting/library` | 知识库原件，应用可写 |

bootstrap 只将 auth 和 library 目录本身设为 UID/GID 1000:1000、权限 0700，随即降权。已有文件需允许该用户按用途读写。数据库目录由数据库镜像管理。

**从 PG17 命名卷切换时**，保留旧配置与卷，先停止写入并校验数据库逻辑备份，另行保存登录密钥和知识原件。在独立目录和项目名下验证 PG18 恢复，核对账号、登录和知识检索后再切换入口。不要把 PG17 的原始数据目录直接交给 PG18。已有 `.env` 须同步更新 `PARENTING_DB_IMAGE=pgvector/pgvector:1.0.0-pg18`。仅替换 Compose 会沿用旧镜像，可能造成数据写入匿名卷。参考 [PostgreSQL 容器目录约定](https://github.com/docker-library/docs/blob/master/postgres/README.md#pgdata)。

## GitHub Actions 镜像发布

推送 `main` 会构建并检查两个 `linux/amd64` 镜像，然后发布到 GHCR。工作流进入默认分支后，也可以从 GitHub Actions 手动选择分支触发。两端共用 `sha-<短提交>-<运行编号>-<尝试次数>` 标签。两个版本镜像发布后，仅当本次构建来自 `main` 且提交仍是分支最新版本时，才同时为 API 和 Web 增加 `latest` 标签。运行摘要提供两个完整的 `镜像名@sha256:…`，首次部署默认使用 `latest`。需要锁定版本时使用同一次运行的两个 digest。 [发布工作流](../../.github/workflows/linux-delivery.yml) · [GHCR 权限和可见性](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)

| 镜像 | 产物及接入 |
| --- | --- |
| `ghcr.io/xiaomaer/ai-parenting-assistant-api` | Fastify 监听 `3000`，镜像包含显式迁移和恢复命令。 |
| `ghcr.io/xiaomaer/ai-parenting-assistant-web` | 非 root Nginx 监听 `8080`，提供 Vite 静态资源与页面深链接。 |

## 前置 Nginx

现有 Nginx 容器持久接入 Compose 默认网络 `parenting-simple_default`（自定义项目名时为 `<项目名>_default`）。无需配置子网或固定 IP。数据库没有发布宿主机端口，但同网容器能访问数据库端口，仅接入可信容器。入口应拒绝未配置的域名，保留原始 Host 和非默认端口。生产写请求校验 HTTPS 来源与 Host 一致。登录限流按代理的直连地址计算。以下规则合入现有站点，应用不管理证书。重建后若上游地址变化，重新加载 Nginx。

```nginx
# 在接入 edge 网络的入口 Nginx 的 HTTPS server 块内 include。
location / {
    proxy_pass http://web:8080;
}

location ~ ^/api(/|$) {
    client_max_body_size 21m;
    proxy_pass http://app:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header Forwarded "";
    proxy_set_header X-Parenting-Client-IP "";
    proxy_set_header Connection "";
    proxy_set_header Accept-Encoding "";
    gzip off;
    proxy_cache off;
    proxy_buffering off;
    proxy_ignore_client_abort off;
    proxy_next_upstream off;
    proxy_read_timeout 120s;
}
```

## 后续维护

首次安装无需维护脚本。后续使用仓库中的维护工具时，第一项参数指向包含 .env 和 docker-compose.yml 的部署目录。使用维护脚本前，将 API、Web 的 `latest` 和数据库的版本标签都替换为实际运行版本的 digest 或本地镜像 ID。保留完整的 `./data` 目录。登录密钥只在首次启动时生成，丢失后原登录会话失效。

升级前记录当前镜像引用，再修改 .env 中的 API 和 Web 引用。执行 `scripts/linux/maintain.sh /opt/parenting /srv/parenting-operations release`，两端停止后先备份再迁移，API 就绪后启动 Web。失败时查明原因，确认旧镜像组兼容当前数据库后才可改回引用并用 `rollback` 代替 `release`，回退不执行迁移。

## 备份与定时任务

手动备份可执行下列命令。运维目录中的快照含 `parenting.dump`、版本及时间 `manifest`、`SHA256SUMS`。时间取自转储前后的 UTC 时间窗，选取可恢复点时以开始时间作为保守下界。在保留期确认前人工检查磁盘占用。 [PostgreSQL 转储工具](https://www.postgresql.org/docs/17/app-pgrestore.html)

```bash
scripts/linux/maintain.sh /opt/parenting /srv/parenting-operations backup
```

定时备份的参考入口使用 `age` 公钥加密，再写入事先挂载的异机存储并回读比对密文。将解密私钥留在独立恢复位置。可使用已有的发布脚本，脚本接收快照目录并在完成加密、异机写入和回读验证后返回成功。 [age 用法](https://github.com/FiloSottile/age#usage)

在 `/etc/parenting/backup.env` 配置以下值，目录须为专用的受控挂载点。systemd 单元示例以 `/opt/parenting` 为部署目录，另将 scripts/linux 下的运维脚本放入对应子目录。路径不同先调整单元。调度按主机时区每天 03:00，错过后由 systemd 补跑。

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

从可信异机位置取回密文，核对来源，再在私有空目录解密、展开和验证。**恢复旧备份会带回快照中仍存在的账号和资料，包括之后已删除或撤下的内容。** Linux 部署不再保存独立删除记录。先在隔离库人工核对及清理，无法核实时保持隔离。

```bash
umask 077
mkdir -m 0700 /srv/parenting-operations/restore-input
age -d -i /private/backup-identity /private/recovered-copy.tar.age |
  tar -xf - -C /srv/parenting-operations/restore-input parenting.dump manifest library.tar SHA256SUMS
scripts/linux/restore.sh /srv/parenting-operations/restore-input \
  "$PINNED_DB_IMAGE" "$COMPATIBLE_APP_IMAGE"
```

工具比对转储和版本清单校验值，建立无网络出口和发布端口的独立 PostgreSQL，使用事务恢复到 `parenting_recovery`。清理程序仅共享该容器的回环网络，撤销旧登录会话、清除对话摘要、终止未结束的运行并重置历史起点。已登记独立记录的其他环境备份须走原有重放流程。维护者取得容器 ID 后核对被注销账号、单对象、知识撤下、旧会话失效、保留账号隔离及向量检索，并记录恢复点、耗时与结果。容器保留供核对。故障时也保持隔离；之后由维护者决定保留证据、移除演练容器及其匿名卷，或另行审批迁移业务数据与角色。

## 历史验收记录

以下为当时版本的演练结果。当前两文件方案的验证见 [OpenSpec 任务](../../openspec/changes/deliver-linux-deployment/tasks.md)。

2026-12-16 在本机 Linux/arm64 Docker 环境使用虚构数据完成仓库交付演练。Nginx 1.30.9 经测试证书实际处理 HTTPS，PostgreSQL 17.12 / pgvector 0.8.7 使用独立测试卷。

| 验收 | 隔离演练结果 |
| --- | --- |
| P03 / A07 | Secure、HttpOnly 和 SameSite Cookie、关闭公开注册、账号隔离、来源与 CSRF、转发头覆盖、深链接及 JSON 404 通过。容器入口的 app/db 无宿主机端口，宿主代理方式只绑定回环。重建容器后保留卷及账号。 |
| P04 | 一次替身回答经 Nginx 收到 10 个事件，首尾约 43 / 2078 毫秒。取消、断开、登出分别以 `USER_CANCELLED`、`DISCONNECTED`、`SESSION_ENDED` 终止。15.063 秒收到真实心跳。15.8 秒总预算场景在 15.047 秒收到心跳，于 15.828 秒以 `TIMEOUT` 终止。关闭修正后，发布中断以 `SERVER_SHUTDOWN` 结束，容器约 421 毫秒退出。启动后只存在原 run，结果为空。 |
| P05 | 空库迁移共 20 条，应用角色不可建库或执行 DDL。用缺少迁移入口的候选镜像模拟失败，确认应用保持停止。候选发布和兼容镜像回退后仍为 20 条迁移。 |
| P06 | 本机测试挂载上的 age 密文回读、解密与转储校验通过。快照时间为上海时间 16:34:56，从解密副本恢复和重放耗时 5 秒。已删除会话未回流，保留会话仍存在，旧登录会话归零。拒绝篡改转储，模拟传输失败时未更新异机成功标记。隔离库 pgvector 查询通过。 |

工程检查 `pnpm check` 通过，前端 69 项、后端 142 项。实际主机重启、公网证书续期或内网可信访问、systemd 定时执行及真实异机副本恢复属于后续环境验收。 [脱敏证据](../acceptance/T20T21-Linux隔离验收.json)

## 第十七轮双镜像演练

- **本机验证范围**　2026-12-23，源码 d4b86bd。在 ARM Mac 的 Docker Desktop 上运行 amd64 API、Web 和测试入口，数据库使用本机 pgvector 镜像。空库迁移、独立记录初始化、建号、表中页面和接口、登录 Cookie、注册关闭、替身问答事件、历史读取和手动备份通过。未推送或拉取实际 GHCR 成品，未验证正式域名、真实模型、实体手机或目标主机。详情见[验收数据](../acceptance/T18-round17-local.json)。

- **维护命令演练**　使用本机固定镜像 ID，重复初始化在已有容器和仅保留非空卷时均被拒绝。浮动 Web 标签在停服前被拒绝。升级候选仅修改两份镜像的标签元数据，检查两端实际 ID 后回退。故意移除迁移入口，确认备份完成、迁移失败且两端停服。
- **启动失败复测**　并发启动时 Web 提前失败，API 可能错过停止信号。改为 API 就绪后启动 Web，使用无法提供 HTTP 的镜像替换 Web，回退命令从执行到两端停服共 8 秒。再用有效镜像回退、发布，三个服务均健康。原组合镜像回退及备份通过。
- **备份边界**　快照包含实际 API、Web 和数据库镜像 ID。定时入口以成功和失败的本机替身验证成功标记写入条件。未在真实 systemd 或异机挂载上运行，未验证远程自动拉取。
