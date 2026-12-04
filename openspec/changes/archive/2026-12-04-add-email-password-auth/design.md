# Design

## Context

参见 proposal.md。现有 `buildApp()`、公开 health、Vite `/api` 代理和统一 JSON 错误可复用；无数据库及私有领域。本批对应 T02，最小 profiles 为 T03 基础子项。

## Goals / Non-Goals

认证交给 Better Auth 与数据库适配器；共享 DTO 不导出数据库 schema。无邮件服务、找回密码、OAuth、完整档案管理或运行中模型请求；D08 / D09 和免费出站约束不变，未实现 run 时不声称登出已能中断模型。

## Decisions

- 用户已确认邮箱密码注册后登录。`autoSignIn: false`，姓名由邮箱本地部分生成（界面仅收邮箱密码），不要求邮箱验证。`AUTH_ALLOW_REGISTRATION` 本地默认 true、生产默认 false；`GET /api/auth-config` 提供公开开关。生产配置必须 HTTPS，未来部署另验。
- 明确 `AUTH_BASE_URL` 与精确 `AUTH_TRUSTED_ORIGINS`，本地包含 5173 / 4173；不用请求 Host 推导地址，不添加 CORS。认证写请求验证 Origin / Fetch Metadata，继续使用库自带检查；业务写额外要求 `X-CSRF-Protection: 1` 和 JSON。认证接口错误映射至稳定中文 `{code,message}`，保留多条 Set-Cookie，不转发凭据错误正文。
- 会话保存在数据库，7 天有效、24 小时更新、Cookie 缓存关闭；`GET /api/me` 仅返回 id / name / email，不返回会话 token。启用认证库限流；禁用认证库详细日志，Fastify 不记录 body、Cookie、authorization 或数据库 URL。
- 认证 before hook 对已注册邮箱返回明确失败，避免关闭自动登录时库默认的合成成功响应；仍由认证库执行限流和密码处理。Fastify 覆盖专用 IP 头作为限流依据，拒绝信任客户端自行传入的转发头。
- `src/db/schema.ts` 管理 user/session/account/verification 及 profiles；迁移使用 Drizzle Kit 生成可审阅 SQL，再补 vector 扩展迁移。`pnpm db:migrate` 显式执行，应用启动不迁移；连接启动探测失败输出通用错误并关闭连接池。
- profiles 仅 id、ownerId、displayName、createdAt，提供 GET / POST `/api/profiles`、GET / PATCH `/api/profiles/:id`，请求严格拒绝额外字段。repository 使用 owner + id 条件，前端暂只实现认证状态，不增加档案页面。
- Compose 固定 `pgvector/pgvector:0.8.7-pg17`，命名卷挂载 `/var/lib/postgresql/data`，宿主默认端口 54329，仅 127.0.0.1。数据库密码必填，配置样例使用占位值；真实本地配置忽略，测试数据库通过专用 URL 与空库初始化提供，不重置已有数据。
- 前端 auth client / hook / 表单分开；复用默认 Card / Button，按官方注册表补 Input / Field，使用原主题和移动优先布局。页面恢复会话失败可重试，注册成功回登录，失效后清除账号视图；不将密码放入 URL / localStorage。

## Risks / Trade-offs

- 未验证邮箱所有权 → 明示当前无邮箱验证；仅本地使用验证，不将其作为已验收的公网注册流程。
- 最小档案并非 T03 完整交付 → 在计划单独标明，后续迁移扩展年龄与临时背景，不提供绕过 D09 的删除。
- 退出与撤销依赖数据库 → 禁用 Cookie cache，以真实 PostgreSQL 集成测试验证重放旧 Cookie；不能以 repository 替身代替。
- 本地 HTTP 无 Secure → HTTPS 配置强制 Secure 并做配置 / Cookie 验证，Linux HTTPS 浏览器验收仍待 S6。

## Migration Plan

创建独立本地命名卷与空测试库，显式迁移后启动应用；检查迁移重复执行、向量查询和端口。迁移失败立即停止；本批不提供私有数据恢复承诺、不删除已有卷、不自动降级迁移或部署。

验证包括类型 / 测试 / 构建、真实数据库的注册登录与所有权、来源 / CSRF 负例、过期 / 撤销 / 退出、开发及预览入口 HTTP 与手机 / PC 浏览器；记录版本与结果后再同步归档。
