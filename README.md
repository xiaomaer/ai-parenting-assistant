# AI 养育助手

面向 0–6 岁孩子家长的 AI 应用实践项目，采用 React + Vite、Tailwind CSS + shadcn/ui、Fastify 和共享契约包。

当前已完成工程工作区、T02 本地邮箱密码认证和 T03 档案 / 临时对象 / 固定会话基础。登录后可用生日或手动年龄建档、编辑、切换对象、记录首个问题及回看历史；尚无 AI 回答、多轮消息、天气或 Linux 部署。开发进度见[实施计划](./docs/实施计划.md)，本批接口、迁移及证据见 [T03 档案与会话](./docs/T03档案与会话.md)。

页面已使用 React Router 拆分，PC 左侧常驻显示新问题、真实最近会话、孩子档案及账号，手机通过抽屉展开侧栏；主区域保留极光光球。档案列表为独立页面，创建 / 编辑通过弹窗完成，提问区可快捷打开并保留草稿与对象；各任务仍有独立 URL，支持刷新与前进 / 后退。路由及实际验证见[页面与路由优化](./docs/页面与路由优化.md)。

## 本地启动

使用 Node.js **24.15.0**、pnpm **10.20.0** 和 Docker Compose。在项目根目录执行首次配置：

```sh
pnpm install --frozen-lockfile
cp .env.example .env
```

按 [T02 配置说明](./docs/T02认证与数据库.md#本地首次启动) 将 `.env` 中的数据库密码及认证密钥替换为随机值；已有 `.env` 时直接补齐配置。然后执行：

```sh
pnpm db:up
pnpm db:migrate
pnpm dev
```

打开 <http://127.0.0.1:5173>，点击“创建账号”，注册后使用邮箱密码登录。进入工作区后可创建孩子档案，也可直接使用临时背景记录问题；手动年龄跨日使用需确认，会话纠正不改变长期档案，AI 回答尚未接入。已有环境先执行 `pnpm db:migrate` 应用 T03 显式迁移。默认后端为 `127.0.0.1:3000`，前端通过 `/api` 代理连接。本批需要数据库与认证配置，不需要模型密钥。按 `Ctrl+C` 停止应用，`pnpm db:down` 停止数据库并保留数据卷。

`pnpm dev` 同时监听共享契约、前端和后端。需要分别调试时，在两个终端运行 `pnpm dev:backend` 和 `pnpm dev:frontend`；修改共享契约后需重启命令，或另开终端运行 `pnpm --filter @parenting/contracts dev`。

## 可选配置

需要调整监听地址或端口时，参考 [.env.example](./.env.example) 编辑项目根目录的 `.env`，同步认证来源后重启服务。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `BACKEND_HOST` | `127.0.0.1` | 后端监听地址及本地代理目标主机 |
| `BACKEND_PORT` | `3000` | 后端端口 |
| `FRONTEND_HOST` | `127.0.0.1` | 前端开发与本地预览监听地址 |
| `FRONTEND_PORT` | `5173` | 前端开发端口，构建预览使用 4173 |
| `DATABASE_PORT` | `54329` | PostgreSQL 本地回环端口 |
| `DATABASE_URL` / `POSTGRES_PASSWORD` | 必填 | 应用连接与本地数据库密码 |
| `BETTER_AUTH_SECRET` | 必填 | 至少 32 字符随机密钥 |
| `AUTH_BASE_URL` | `http://127.0.0.1:5173` | 认证明确 origin |
| `AUTH_TRUSTED_ORIGINS` | `http://127.0.0.1:4173` | 其他精确可信 origin |
| `AUTH_ALLOW_REGISTRATION` | 本地 true / 生产 false | 注册入口开关 |

默认仅本机访问，端口占用时启动失败，不自动换端口。`VITE_*` 变量可能进入浏览器产物，不放密钥。

## 检查与构建

| 命令 | 用途 |
| --- | --- |
| `pnpm check` | 依次执行类型检查、测试和构建 |
| `pnpm typecheck` | 类型检查 |
| `pnpm test` | 运行测试 |
| `pnpm build` | 按包依赖顺序构建 |
| `pnpm db:migrate` | 显式迁移应用数据库；启动不自动迁移 |
| `pnpm test:integration` | 独立 `_test` 数据库的真实认证 / 归属测试，准备方法见 T02 说明 |

构建后端和前端分别输出到 `apps/backend/dist`、`apps/frontend/dist`。执行 `pnpm build` 后，在两个终端分别运行以下命令，即可打开 <http://127.0.0.1:4173> 检查构建产物：

```sh
pnpm start:backend
```

```sh
pnpm preview:frontend
```

Vite 预览仅用于本地检查，Linux 生产部署尚未实现。

## 项目结构

```text
apps/frontend/        React 前端与 Vite 代理
apps/backend/         Fastify 后端
packages/contracts/   共享 JSON Schema、类型与运行时校验
docs/                 需求、开发任务、实施计划与技术文档
openspec/             能力规格、变更与归档
tests/fixtures/       虚构业务验收样例
knowledge/sources/    待核查的公开资料候选
```

当前提供 `GET /api/health/live`，返回 `{"status":"ok"}`，仅表示进程可响应，不执行数据库查询。未知 API 返回 JSON 404；认证接口见 [T02 说明](./docs/T02认证与数据库.md#认证与私有接口)，档案与会话契约见 [T03 说明](./docs/T03档案与会话.md#接口与迁移)。就绪检查和 SSE 尚未实现。

## 前端开发

- 路由入口位于 `apps/frontend/src/app.tsx`，认证与业务布局位于 `features/navigation`；`/login` / `/register` 独立于受保护业务页，不在一个工作区内按布尔状态切换所有页面。
- `/ask` 保存问题后进入 `/conversations/:id`；`/conversations` 浏览历史；`/children` 管理档案，创建 / 编辑使用有独立地址的弹窗；`/account` 集中处理退出。深链接在开发与构建预览通过，Linux 的 SPA fallback 需随部署验收。

- 当前主题采用用户确认的蓝紫极光配色，新问题展示 CSS 珠光光球、组合提问区及五类话题示例；示例只填入草稿，保存仍使用真实档案和会话接口。登录 / 注册继续保留亲子共读插画双栏与手机表单结构，主题色统一调整，历史记录见 [登录页视觉记录](./docs/T02认证与数据库.md#登录页视觉更新2026-12-04)。
- 通用组件位于 `apps/frontend/src/components/ui`，优先使用 shadcn/ui 默认样式，通过 `apps/frontend/src/globals.css` 的主题 token 调整配色。
- 组合提问区为用户确认的局部样式例外，允许调整 Textarea、对象选择及容器外观；不修改通用组件源文件。光球与渐变位于 `styles/aurora.css`，支持减少动态效果；年龄字段仍复用完整业务表单。
- 页面布局使用 Tailwind，采用移动优先与内置断点，分别检查手机和 PC；业务状态放在 feature hook / 请求层。
- `@/` 指向 `apps/frontend/src`；组件生成配置见 `apps/frontend/components.json`。

在项目根目录按需添加组件：

```sh
pnpm --filter @parenting/frontend exec pnpm dlx shadcn@4.24.0 add <组件名>
```

## 后端开发

- `apps/backend/src/app.ts` 导出 `buildApp()`，负责组装 Fastify、注册路由和统一错误处理；`server.ts` 负责监听端口与进程关闭，`config.ts` 负责读取并校验环境配置。
- API 统一使用 `/api` 前缀；前后端共享的 JSON Schema、类型与运行时校验放在 `packages/contracts`，不导出数据库连接、模型调用等服务端实现。
- 错误响应使用统一的 `{ code, message }` 结构，不向客户端返回原始异常或堆栈。
- 接口测试位于 `apps/backend/test`，使用 Node.js 内置测试工具与 Fastify `app.inject()`，无需启动监听端口；测试结束后关闭应用。

在项目根目录执行后端测试，先构建共享契约：

```sh
pnpm --filter @parenting/contracts build
pnpm --filter @parenting/backend test
```

## 文档入口

- [开发约定](./AGENTS.md)：协作、OpenSpec 和提交规则。
- [需求梳理](./docs/需求梳理.md)、[用户流程](./docs/MVP用户流程.md)：产品需求与交互。
- [实施计划](./docs/实施计划.md)、[开发任务](./docs/MVP开发任务.md)：当前进度与验收要求。
- [T02 认证与数据库](./docs/T02认证与数据库.md)：注册登录、配置、迁移、接口和实际验证记录。
- [技术设计](./docs/技术设计.md)、[技术选型](./docs/技术选型与决策.md)：目标架构与选型决策。
- [OpenSpec 归档](./openspec/changes/archive/)：历史变更与验证记录。
