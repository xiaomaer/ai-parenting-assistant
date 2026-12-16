# 本地应用镜像

## Why

开发代理与独立迁移已有本地证据。当前 Compose 只启动数据库，缺少同源应用容器，P02 与 P05 的镜像回退还无法演练。

## What Changes

- 构建带前端、Fastify、生产依赖及 SQL 迁移的非 root 应用镜像。
- 提供本地 Compose 配置，在同一回环入口验证页面、认证、API 和 SSE。
- 用独立卷和虚构数据验证应用重建与兼容镜像回退。

## Capabilities

### New Capabilities

- `local-application-image` 从锁定的构建输入启动、迁移和更换本地应用容器。

## Impact

覆盖 T19 / P02 和 T21 / P05 镜像回退。本批使用本地容器链路，Linux HTTPS 与异机恢复另有验收入口。
