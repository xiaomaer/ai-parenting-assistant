# AI 养育助手

面向 0–6 岁孩子家长的 AI 应用实践项目，采用 React + Vite、Fastify 和共享契约包。当前完成 **T00 开发基线与 T01 工程工作区**，页面用于检查前后端连接；问答、登录、数据库、天气和 Linux 部署尚未实现。

## 本地启动

在项目根目录执行，使用 Node.js **24.15.0** 与 pnpm **10.20.0**；Node 版本约束为 `>=24.15.0 <25`，pnpm 为 `>=10.20.0 <11`。依赖由单个 `pnpm-lock.yaml` 锁定。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

打开 <http://127.0.0.1:5173>。默认后端为 `127.0.0.1:3000`，前端通过同源 `/api` 代理连接。首次启动不需要 `.env`、Docker、数据库或模型密钥，也不会调用模型、天气等外部服务。终端提示 `.env not found. Continuing without it.` 不影响默认启动。

`pnpm dev` 先构建共享契约，再同时监听共享包、前端和后端。按 `Ctrl+C` 停止本次启动的开发进程；pnpm 在信号终止时可能显示退出提示。

需要分别调试时，在两个终端执行：

```sh
pnpm dev:backend
```

```sh
pnpm dev:frontend
```

两个独立命令都会先构建契约；独立运行时修改共享契约后需重新执行命令，或另开终端运行 `pnpm --filter @parenting/contracts dev`。前后端端口占用会启动失败，不自动改用其他端口。

## 可选配置

需要调整监听地址或开发端口时，将 [.env.example](./.env.example) 复制为项目根的 `.env`；已有 `.env` 时直接编辑，不覆盖现有内容。

| 变量 | 默认值 | 用途 |
| --- | --- | --- |
| `BACKEND_HOST` | `127.0.0.1` | 后端监听地址及本地代理目标主机 |
| `BACKEND_PORT` | `3000` | 后端端口，整数 1–65535 |
| `FRONTEND_HOST` | `127.0.0.1` | 前端开发与本地预览监听地址 |
| `FRONTEND_PORT` | `5173` | 前端开发端口，整数 1–65535；构建预览使用 4173 |

本阶段默认仅本机访问。前端使用 Vite 的默认 `VITE_` 公开变量规则，任何 `VITE_*` 都可能进入浏览器产物，不放密钥。后端通过 Node 加载根 `.env`；改环境配置后重启相关服务。

## 检查与构建

```sh
pnpm check
```

依次执行工作区类型检查、12 项 Node 测试和构建，也可分别运行 `pnpm typecheck`、`pnpm test`、`pnpm build`。构建遵循包依赖顺序，共享包输出 ESM 与类型声明，后端输出 `apps/backend/dist`，前端输出 `apps/frontend/dist`。

本地检查构建产物时，先执行 `pnpm build`，然后在两个终端执行：

```sh
pnpm start:backend
```

```sh
pnpm preview:frontend
```

打开 <http://127.0.0.1:4173>。这是 Vite 的本地构建预览，**不能作为 Linux 生产服务器**；Fastify 托管静态文件、容器、HTTPS、数据库和迁移由后续 T19–T21 实施。两个终端分别按 `Ctrl+C` 停止。

## 目录与当前接口

```text
docs/                 需求、用户流程、开发任务、实施计划与技术文档
apps/frontend/        React 页面、连接 hook、请求层与 Vite 代理
apps/backend/         Fastify 应用、进程入口、配置与注入测试
packages/contracts/   公开 JSON Schema、类型和健康响应运行时校验
openspec/             当前能力规格、变更与归档
tests/fixtures/       虚构业务基线样例；尚未运行产品验收
knowledge/sources/    待核查的公开资料候选；尚未导入内容
```

共享包没有 Fastify、React、数据库或其他服务端运行依赖，不导出服务实现。后端 `app.ts` 负责组装、`server.ts` 负责监听与信号关闭。

| 请求 | 当前行为 |
| --- | --- |
| `GET /api/health/live` | HTTP 200，严格 JSON `{"status":"ok"}`；只表示进程可响应，不代表数据库或业务可用 |
| 未知 `/api` GET / POST | HTTP 404，JSON `NOT_FOUND`，不回退前端 HTML |
| 无效 JSON / 内部异常 | 通用 JSON 错误，不回显输入、原始错误或堆栈 |

页面校验返回结构，最多等待 5 秒；失败可重试，卸载及过时请求不会更新界面。`/api/health/ready`、认证和 SSE 尚未实现。

## 实际锁定版本

以下为 2026-12-03 本机安装并验证的版本，不表示对其他环境或未来版本的兼容承诺。

| 工具 / 依赖 | 版本 |
| --- | --- |
| Node.js / pnpm | 24.15.0 / 10.20.0 |
| TypeScript / tsx | 7.0.2 / 4.23.15 |
| React / React DOM | 19.3.1 / 19.3.1 |
| Vite / React 插件 | 8.4.1 / 6.3.1 |
| Fastify | 5.12.8 |
| Node / React / React DOM 类型 | 24.19.4 / 19.3.3 / 19.3.0 |

Drizzle、Better Auth、AI SDK 和 PostgreSQL / pgvector 已纳入技术路线，当前未安装或接入。

## T01 验证记录

2026-12-03，本机 macOS / Node 24.15.0 / pnpm 10.20.0：

| 检查 | 实际结果 |
| --- | --- |
| 冻结安装 | `pnpm install --offline --frozen-lockfile` 通过，使用首次安装后缓存；未做清空缓存冷安装 |
| 类型 / 测试 / 构建 | `pnpm check` 通过；后端 6 项、前端请求层 6 项测试，无跳过 |
| 开发启动 | `pnpm dev` 同时启动两个应用和契约 watch；`dev:backend` / `dev:frontend` 两终端独立启动及代理连接也通过；无 `.env`、数据库或外部凭据 |
| HTTP 开发链路 | 直接 3000 与经 5173 代理的健康响应、未知 GET / POST JSON 404 均通过 |
| 构建预览链路 | 构建后端 + 4173 预览的 HTML / JS、健康响应及未知 GET / POST JSON 404 通过 |
| 浏览器状态 | 显示真实成功；停止后端后重试显示失败；恢复构建后端后重试成功 |
| PC / 移动布局 | 1280×800、375×812 检查通过；无横向溢出，手机重试按钮高 44px |
| 进程清理 | 停止本次服务后，3000 / 4173 / 5173 均可重新绑定 |

环境限制：依赖安装使用已授权网络；受限执行环境的回环连接 / 监听或信号操作遇到 `EPERM` 后，使用授权执行完成验收。没有修改全局 registry 或系统网络配置。

以上只验证 **A07 的代理、契约与 JSON 404 子项**。完整 A07（Cookie、来源 / CSRF、登录和流）、30 条业务验收、其他应用验收与 P01–P06 部署验收均未执行。前端网络替身测试与真实本地 HTTP / 浏览器检查分别记录，没有调用 Gemini。

OpenSpec 变更 [establish-application-workspace](./openspec/changes/archive/2026-12-03-establish-application-workspace/tasks.md) 的 5/5 子任务已完成；[application-health 主规格](./openspec/specs/application-health/spec.md) 的 4 条需求已逐条同步并严格校验，随后归档。归档命令使用 `--skip-specs` 避免重复合并已同步内容，不表示跳过规格验证。

## 开发入口

- [开发约定](./AGENTS.md)：OpenSpec、改动范围和提交规则。
- [实施计划](./docs/实施计划.md)、[开发任务](./docs/MVP开发任务.md)：当前进度与后续验收。
- [技术设计](./docs/技术设计.md)、[技术选型](./docs/技术选型与决策.md)：完整目标架构；未来模块不等于已实现。
- [开发基线](./docs/开发基线.md)：T00 的历史快照。

下一批为 T02 认证及其数据库基础，先落实登录方式与相应 OpenSpec 变更，再进入实现。
