# Proposal

## Why

本地镜像、独立删除记录和恢复重放已有验收，Linux 环境仍缺部署入口和可复跑的发布、备份流程。落实 T20 / T21 的仓库交付，并为目标主机保留独立验收。

## What Changes

- 增加Linux Compose 默认网络和 ./data 目录挂载、单数据库账号、前置 Nginx 同源接入与限制公开注册的运维入口。
- 沿用现有运行截止时间与取消机制，在等待期间发送不影响业务事件的 SSE 心跳。
- 增加显式迁移、发布前备份、兼容镜像回退、定时备份和隔离恢复入口。
- 增加 GitHub Actions 的 Linux amd64 镜像发布，前后端分别推送 GHCR，main 最新提交额外发布 latest 标签。
- 中文操作说明区分 Docker 隔离演练和目标服务器验收。复用现有 Nginx 和证书流程，访问方式、异机位置和保留期按目标设施配置。

## Capabilities

### New Capabilities

- `linux-application-delivery`：Linux 同源入口、流式连接、发布及备份恢复操作。

### Modified Capabilities

无。

## Impact

涉及 Docker Compose、后端环境读取与 SSE、Linux 运维脚本和实施记录。复用既有应用镜像、pgvector、显式 SQL 和删除重放工具，关联 T20 / T21、P03–P06 和 A07。

## 第十七轮补充（T20 / T21）

将已联测的双镜像配置接入统一维护入口，避免手动拼接覆盖文件导致发布时丢失 Web 或错误加载前端目录。入口由外部 Nginx 管理，不接管证书、账号或服务器。

## 两文件交付（T20 / P03）

现有双镜像首次安装需要另外传送多份配置和脚本。首次部署由 docker compose up -d 自动完成空库迁移和登录密钥初始化，仅提供 .example.env 和 docker-compose.yml。移除 Linux 单镜像及覆盖文件，后续维护复用两文件配置。

Linux 首次部署由应用与迁移共用一个数据库账号，仅自动生成登录密钥。取消独立删除记录与重放，恢复旧备份前须人工核对后续删除。
