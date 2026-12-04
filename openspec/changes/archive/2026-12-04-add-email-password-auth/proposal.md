# Proposal

## Why

T01 已交付工程工作区，但尚无数据库、注册、登录与权限边界。用户确认先以邮箱密码注册，再使用邮箱密码登录，本批落实 T02，支撑后续档案及模型功能。

## What Changes

- 本地 Compose 启动仅回环暴露的 PostgreSQL / pgvector，使用 Drizzle 显式迁移认证表与最小档案表。
- Better Auth 提供邮箱密码注册、登录、退出与会话撤销；注册不自动登录，不发送验证邮件，暂不接入找回密码或 OAuth。
- 前端通过同源 `/api` 注册、登录、恢复会话及退出；登录前后明确区分状态，组件保持默认样式并适配手机和 PC。
- 私有接口每次查询数据库会话；业务写入校验来源和 CSRF，最小档案的列表、详情与更新查询均过滤 owner。
- 本地允许注册；保留 Linux 生产默认关闭注册的原约定，通过配置明确控制。
- 不实现 T03 年龄、临时对象、会话绑定或档案页面，不实现 AI、部署、恢复、提交和推送。

## Capabilities

### New Capabilities

- `account-auth`: 邮箱密码认证、数据库会话、同源防护、最小档案归属与响应式认证界面。
- `database-foundation`: 本地数据库与显式迁移、扩展、连接生命周期。

### Modified Capabilities

- `application-health`: 认证接入后启动需数据库与认证配置；公开进程健康响应仍独立于外部依赖，连接正常不等同问答已可用。

## Impact

涉及 `apps/backend`、`apps/frontend`、`packages/contracts`、根 Compose / 脚本 / 配置和中文文档。新增已选 Better Auth、Drizzle 及 PostgreSQL 驱动依赖。关联 T02、T03 基础子项、T19 / T21 数据库基础，以及 B04、B12、A07 和 P01 的相关子场景；不将这些完整编号用例提前判为通过。
