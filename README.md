# AI 养育助手

面向 0–6 岁孩子家长的 AI 应用实践项目，采用 React + Vite、Tailwind CSS + shadcn/ui、Fastify 和共享契约包。当前完成 **T00 开发基线与 T01 工程工作区**，页面用于检查前后端连接；问答、登录、数据库、天气和 Linux 部署尚未实现。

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

## 前端样式与组件

前端使用 **Tailwind CSS v4 + shadcn/ui**。布局、响应式和状态使用 Tailwind 工具类；`apps/frontend/src/styles.css` 维护主题 token 和基础规则，`mobile:` 表示原页面的 `max-width: 600px` 边界。`@/` 指向 `apps/frontend/src`。

- 通用组件位于 `apps/frontend/src/components/ui`，当前按需引入 Button、Badge、Card；页面优先复用这些组件，业务状态继续放在 feature hook / 请求层。
- `apps/frontend/components.json` 保存 shadcn/ui 注册表、别名和样式入口配置。本轮组件由官方 CLI `shadcn@4.24.0` 的 `new-york` 注册表生成，类名合并使用生成结果中的 `cn` 包；组件源码由本项目维护。
- 新增通用组件时，在项目根执行 `pnpm --filter @parenting/frontend exec pnpm dlx shadcn@4.24.0 add <组件名>`，只添加实际需要的组件，并检查依赖与主题差异；CLI 没有作为应用运行依赖安装。
- 通用组件先直接使用 shadcn/ui 默认样式，只通过主题色 token 调整配色；不为复刻旧页面覆盖组件尺寸、圆角、字号、边框、阴影或焦点。Card 使用 CardHeader / CardContent 等默认组合，状态色仅表达检测中、成功和失败。
- 后续页面统一采用“组件默认外观 + 主题色定制 + 页面响应式布局”：通过 Tailwind 调整页面宽度、间距、排列和列数，分别检查手机与 PC；组件可跨端使用不代表整页会自动适配。
- 保留现有中文文案、主题配色与页面外围响应式布局；按钮使用默认尺寸，圆角采用官方默认 `0.625rem` 及对应比例。Tailwind v4 的现代浏览器要求见[官方兼容说明](https://tailwindcss.com/docs/compatibility)，旧浏览器未经验证。

## 实际锁定版本

原工程版本于 2026-12-03 验证，样式与组件依赖于 2026-12-04 接入；不表示对其他环境或未来版本的兼容承诺。

| 工具 / 依赖 | 版本 |
| --- | --- |
| Node.js / pnpm | 24.15.0 / 10.20.0 |
| TypeScript / tsx | 7.0.2 / 4.23.15 |
| React / React DOM | 19.3.1 / 19.3.1 |
| Vite / React 插件 | 8.4.1 / 6.3.1 |
| Fastify | 5.12.8 |
| Tailwind CSS / Vite 插件 | 4.3.5 / 4.3.5 |
| Radix UI / class-variance-authority / cn | 1.8.1 / 0.7.1 / 0.5.2 |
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

## Tailwind 与组件迁移验证记录

以下为首次迁移的历史记录；其中保留旧外观、44px 按钮与自定义焦点的结果，已由下文「组件默认样式验证记录」更新。

2026-12-04，分支 `mmy/tailwind-shadcn`；关联 T01 工程基础补充与 T09 页面基础。

| 检查 | 实际结果 |
| --- | --- |
| 冻结安装 | `pnpm install --offline --frozen-lockfile` 通过，使用本轮下载后的本机缓存；未验证清空缓存冷安装 |
| 类型 / 测试 / 构建 | `pnpm check` 通过，已有 12 项测试全部通过；焦点样式与类名入口调整后，前端类型检查和构建再次通过 |
| 组件生成配置 | README 中的工作区命令可执行；`shadcn@4.24.0 info --json` 识别 Vite、Tailwind v4、`@/` 和三类组件 |
| 桌面布局 | 应用内浏览器 1280×800，页头、主区域、标题、连接卡片、按钮和页脚的测量位置与尺寸与迁移前基准一致；截图已目视核对，未做像素差分 |
| 手机与断点 | 375×812、600×812、601×812 均无横向溢出；600px 卡片纵向、601px 横向，按钮高 44px |
| 真实本地 API 状态 | 4173 构建预览代理到独立 3101 后端：连接成功；暂停验收后端时显示检测中、禁用按钮与 `aria-busy=true`，5 秒超时显示失败；恢复进程后通过 Enter 重试成功 |
| 键盘与状态样式 | 手机 Tab 可到达重试按钮，焦点描边为主题绿色、2px 实线、偏移 4px；检测中弱化色与 0.55 透明度、失败错误色均已检查 |

环境说明：依赖安装 / 冻结安装使用授权网络与本机 pnpm 缓存；受限执行的回环监听遇到 `EPERM` 后使用授权执行启动验收服务。未调用 Gemini、天气或数据库；未验证旧浏览器及 Linux 部署，未将完整 A07 或业务用例标为通过。项目没有独立 lint / formatter 脚本，本轮使用类型检查与 `git diff --check` 检查源码和空白。

本次只迁移实现方式，`application-health` 契约不变；OpenSpec 变更使用 `skip_specs: true` 表示没有增量规格，格式校验不能代替上述软件与浏览器验证。

变更 [migrate-frontend-to-tailwind](./openspec/changes/archive/2026-12-04-migrate-frontend-to-tailwind/tasks.md) 已完成 4/4 子任务并归档；健康能力主规格保持不变。

## 组件默认样式验证记录

2026-12-04，按用户要求移除组件调用处的外观覆盖。Button、Badge 和 Card 使用已引入的 shadcn/ui 默认样式；定制仅保留主题配色与连接状态语义色，页面外围布局与文案保留。

| 检查 | 实际结果 |
| --- | --- |
| 类型 / 构建 / 测试 | `pnpm --filter @parenting/frontend build` 通过，包含前端类型检查；`pnpm --filter @parenting/frontend test` 的 6 项现有测试全部通过 |
| 桌面 / 手机 | 应用内浏览器检查 1280×800、375×812、600×812、601×812，均无横向溢出；桌面和手机截图已目视检查 |
| 默认视觉 | Button 高 36px、圆角 8px、字号 14px；Card 圆角 14px 且保留默认阴影；Badge 使用默认胶囊形状；Button 和 Badge 均使用项目绿色主色 |
| 默认焦点 / 禁用态 | Tab 到达重试按钮，显示组件默认 3px、50% 主题色光环；检测中 `disabled=true`、透明度 0.5、`pointer-events: none` |
| 真实本地连接 | 4173 构建预览代理到独立 3101 后端；成功、暂停后端后的检测中及 5 秒超时失败、恢复后 Tab / Enter 重试成功均通过；浏览器未记录脚本错误 |

本轮未新增依赖或修改组件库样式源码，后端和健康契约未变，因此未重复完整工作区检查或依赖安装；不新增只验证样式实现的单元测试。未验证旧浏览器及 Linux 部署。此前 44px 和旧焦点记录仅代表首次迁移，不再作为当前组件约定。

变更 [use-default-component-styles](./openspec/changes/archive/2026-12-04-use-default-component-styles/tasks.md) 已完成 2/2 子任务并归档；本约定已同步至 `AGENTS.md` 和 OpenSpec 上下文，供后续开发遵循。

## 开发入口

- [开发约定](./AGENTS.md)：OpenSpec、改动范围和提交规则。
- [实施计划](./docs/实施计划.md)、[开发任务](./docs/MVP开发任务.md)：当前进度与后续验收。
- [技术设计](./docs/技术设计.md)、[技术选型](./docs/技术选型与决策.md)：完整目标架构；未来模块不等于已实现。
- [开发基线](./docs/开发基线.md)：T00 的历史快照。

下一批为 T02 认证及其数据库基础，先落实登录方式与相应 OpenSpec 变更，再进入实现。
