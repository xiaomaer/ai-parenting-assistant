# Linux 双镜像部署清单

适用于 GitHub Actions 发布的 **linux/amd64 API + Web**，入口为同机已有的 Nginx 容器。服务器保留匹配版本的部署文件，无需安装 Node 或重新构建。此示例沿用[基础 Compose](../../../compose.linux.yaml)，额外加载[双镜像覆盖文件](../../../compose.linux.split.yaml)。组合镜像的用法见[原部署手册](<../T20T21 Linux交付.md>)。

## 1. 服务器准备

- Linux x86_64、Docker Engine、Docker Compose v2、Bash、OpenSSL、sha256sum。为数据库、知识原件和每次完整备份预留空间。
- 将同一版本的 `compose.linux.yaml`、`compose.linux.split.yaml`、`scripts/linux/`、`docs/implementation/linux-images/` 按原目录结构放入 `/opt/parenting`，保留脚本执行权限。另取两个环境模板和需要的 `systemd/` 文件。不要上传开发机的 .env、数据库卷或私有资料。
- 域名解析到入口，配置匹配的 TLS 证书、续期和访问范围。手机通过同一个 HTTPS 域名访问。只让入口对授权网络提供 HTTPS，不发布 3000、8080、5432。
- 从同一次 [Actions 工作流](../../../.github/workflows/linux-delivery.yml)的运行摘要复制两个完整镜像引用。如果包为私有，先使用有读取权限的凭据登录 ghcr.io。数据库使用已核验的 PostgreSQL 17 + pgvector 0.8.7 镜像，固定 digest。

## 2. 必填配置

将[部署模板](../../../.env.linux.example)复制到 `/etc/parenting/compose.env`，[运行模板](../../../.env.linux.runtime.example)复制到 `/etc/parenting/runtime.env`。两个文件设为 0600，维护者独占目录。不要把真实配置提交到仓库。

| compose.env | 填写内容 |
| --- | --- |
| PARENTING_APP_IMAGE | ghcr.io/xiaomaer/ai-parenting-assistant-api@sha256:实际摘要 |
| PARENTING_WEB_IMAGE | ghcr.io/xiaomaer/ai-parenting-assistant-web@sha256:实际摘要 |
| PARENTING_DB_IMAGE | pgvector/pgvector@sha256:实际摘要 |
| PARENTING_HTTPS_ORIGIN | 如 https://parenting.example.com ，非默认端口也要写，不带路径或尾斜杠 |
| PARENTING_EDGE_SUBNET / PARENTING_EDGE_DYNAMIC_RANGE | 例 172.31.84.0/28 和 172.31.84.8/29，先检查与主机及 Docker 网络无重叠 |
| PARENTING_TRUSTED_PROXY | 入口 Nginx 在 edge 网络上的固定 IP，例如 172.31.84.2，排除在动态地址池外 |
| PARENTING_RUNTIME_ENV | /etc/parenting/runtime.env |
| PARENTING_SECRET_DIRECTORY | /etc/parenting/secrets |
| PARENTING_RECOVERY_DIRECTORY | /srv/parenting-independent/journal，独立持久存储，UID/GID 1000:1000 可写，权限 0700 |

**密钥**　仅在新环境初始化一次。密钥目录 0700，分别用 `openssl rand -hex 32` 生成五个不同的单行文件，名称为 `db-admin-password`、`db-app-password`、`db-migration-password`、`auth-secret`、`recovery-key`。确保容器对应用户能读，例如维护者独占目录内的文件 0444。单独保管恢复密钥和最新删除记录。不要在升级时覆盖这些文件或重新初始化记录。

**runtime.env**　首次仅验证入口可用时使用以下四行独立配置，避免模型出站。

```dotenv
MODEL_MODE=fixture
KNOWLEDGE_ENABLED=false
WEATHER_ENABLED=false
CONTEXT_SUMMARY_ENABLED=false
```

正式启用时按运行模板改为 `MODEL_MODE=remote`，填写下表。保留模板其余超时、并发和配额设置或按实际额度调整。

| 功能 | 运行配置 |
| --- | --- |
| 聊天 | CHAT_PROTOCOL、CHAT_BASE_URL、CHAT_API_KEY、CHAT_MODEL_ID、MODEL_PROJECT_ALIAS、MODEL_RPM/TPM/RPD |
| 知识库 | KNOWLEDGE_ENABLED=true，独立填写 EMBEDDING_PROTOCOL、EMBEDDING_BASE_URL、EMBEDDING_API_KEY、EMBEDDING_MODEL_ID、EMBEDDING_DIMENSIONS、EMBEDDING_PROJECT_ALIAS 及配额。模板为 768 维，换向量模型需重建索引和复测阈值 |
| 知识管理 | 建号登录后从 /api/me 获取 ID，填入 KNOWLEDGE_ADMIN_ACCOUNT_IDS，再到 /admin/knowledge 导入和索引资料。新环境不会自动带入本机知识库 |
| 可选能力 | 天气和摘要按模型能力开启，重排默认关闭，启用时补全 RERANK 组和阈值。配置服务器到对应服务的出站访问 |

## 3. 首次启动

以下 Bash 命令用于**新空卷**。维护脚本会校验三个固定镜像并拉取本机缺失的 digest，使用离线镜像 ID 时须先导入。保留 compose.env 及其指向的目录，勿将密钥写入命令行。

```bash
set -euo pipefail
cd /opt/parenting
dc() {
  docker compose --env-file /etc/parenting/compose.env \
    -f compose.linux.yaml -f compose.linux.split.yaml "$@"
}
dc config -q
scripts/linux/maintain.sh /etc/parenting/compose.env /srv/parenting-operations bootstrap --split
dc ps
```

bootstrap 创建数据库、检查空库、执行迁移、登记独立记录并等待两端就绪。已有服务容器时拒绝重复执行。若首次启动中断，先核对数据库、检查点和独立文件，不要清卷或覆盖密钥。若仅因目录权限导致首次登记失败，修正为 0700 并确认 UID 1000 可写。只有确认迁移已完成、从未登记且为新库时，才运行 `dc run --rm -T --no-deps app node dist/data-deletions/recovery-cli.js init`。确认已完成登记后可用下文的 rollback 以当前已核验的兼容配置启动两端。

公开注册默认关闭。准备仅维护者可读的临时 JSON 文件，包含 email、name 和 password 三个字段，通过标准输入建号，完成后移除临时文件。

```bash
dc run --rm -T --no-deps app node dist/auth/create-account.js < /path/to/private-account.json
scripts/linux/maintain.sh /etc/parenting/compose.env /srv/parenting-operations backup --split
```

## 4. 同域 HTTPS 入口

将现有入口 Nginx 容器持久连接到外部网络 `parenting-assistant-linux_edge`（自定义项目名时按实际名称修改）。在入口自己的 Compose 中保留原有网络，合并以下配置，服务名按实际替换。

```yaml
services:
  nginx:
    networks:
      parenting:
        ipv4_address: 172.31.84.2
networks:
  parenting:
    external: true
    name: parenting-assistant-linux_edge
```

在专用 HTTPS server 中引入[入口配置片段](./nginx.split.conf)，替换冲突的 location。检查入口容器能解析 app 和 web，执行 `nginx -t` 后重载。应用重建后再次检查并重载，以刷新上游地址。

| 验收 | 期望 |
| --- | --- |
| /ask、/children 和页面引用的 JS | 页面和资源 200，缺失资源 404 |
| /api/health/ready、/api/unknown | 分别返回 JSON 200 和 JSON 404 |
| 手机浏览器 | 使用正式域名，确认证书、登录、提问、停止、回看和退出，未登录访问 /api/me 应为 401 |
| 切换正式模型 | 修改 runtime.env，执行 `dc up -d --force-recreate --wait app`，重载入口，验证实际回答、引用与用量 |

## 5. 升级、兼容回退与定时备份

所有操作使用相同的 Compose 项目名、运维目录和 `--split`。升级前限制外部访问，保留上一组 compose.env 为 previous.env，另行保存运行配置。更新 compose.env 中同一批次的 API 和 Web digest，保持数据库镜像不变。先确认迁移兼容性。

```bash
cd /opt/parenting
scripts/linux/maintain.sh /etc/parenting/compose.env /srv/parenting-operations release --split
```

脚本先检查并准备镜像，核对运行中的数据库，再停止两端、生成校验备份、迁移并重建两端。迁移失败时保持停服，启动失败时请求停止两端。检查故障原因后，只有已验证当前库和恢复记录兼容旧版本时才执行下面的回退。若运行配置也有变化，先恢复匹配的运行配置。

```bash
cd /opt/parenting
scripts/linux/maintain.sh /etc/parenting/previous.env /srv/parenting-operations rollback --split
```

回退不迁移、不还原数据库。回退成功后将生效的镜像配置同步回 compose.env，避免定时作业沿用失败候选。每次更新或回退后重载入口并复验第 4 节，再恢复访问。不兼容变更保留现场，执行隔离恢复。

按[定时备份说明](<../T20T21 Linux交付.md#备份与定时任务>)配置 age、异机挂载、backup.env 和 systemd 单元。**启用定时器前**安装[双镜像服务覆盖文件](../../../systemd/parenting-backup-split.conf)，路径不同需同步修改 ExecStart。

```bash
cd /opt/parenting
install -D -m 0644 systemd/parenting-backup-split.conf /etc/systemd/system/parenting-backup.service.d/split.conf
systemctl daemon-reload
systemctl cat parenting-backup.service
systemctl start parenting-backup.service && systemctl enable --now parenting-backup.timer
```

确认首次异机备份成功后再启用定时器。核对时区、保留周期和失败通知。真实使用前从异机副本隔离恢复，核对独立记录、旧登录失效、删除及知识原件。

## 6. 验收记录

- **本机验证范围**　2026-12-23，源码 d4b86bd。在 ARM Mac 的 Docker Desktop 上运行 amd64 API、Web 和测试入口，数据库使用本机 pgvector 镜像。空库迁移、独立记录初始化、建号、表中页面和接口、登录 Cookie、注册关闭、替身问答事件、历史读取和手动备份通过。未推送或拉取实际 GHCR 成品，未验证正式域名、真实模型、实体手机或目标主机。详情见[验收数据](../../acceptance/T18-round17-local.json)。

- **维护命令演练**　使用本机固定镜像 ID，重复初始化在已有容器和仅保留非空卷时均被拒绝。浮动 Web 标签在停服前被拒绝。升级候选仅修改两份镜像的标签元数据，检查两端实际 ID 后回退。故意移除迁移入口，确认备份完成、迁移失败且两端停服。
- **启动失败复测**　并发启动时 Web 提前失败，API 可能错过停止信号。改为 API 就绪后启动 Web，使用无法提供 HTTP 的镜像替换 Web，回退命令从执行到两端停服共 8 秒。再用有效镜像回退、发布，三个服务均健康。原组合镜像回退及备份通过。
- **备份边界**　快照包含实际 API、Web 和数据库镜像 ID。定时入口以成功和失败的本机替身验证成功标记写入条件。未在真实 systemd 或异机挂载上运行，未验证远程自动拉取。
