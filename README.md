# AI 养育助手

新服务器部署只需 [.example.env](./.example.env) 和 [docker-compose.yml](./docker-compose.yml)，见 [Linux 交付](#linux-交付)。

**2026-12-17 知识库升级**　已有环境请先备份。迁移 0022 只删除七张空旧表，旧数据或额外依赖会阻止升级。维护资料请使用 `/admin/knowledge`，`pnpm knowledge validate --file <路径>` 仅供离线校验旧清单。详见[升级与恢复说明](./docs/implementation/T04T05知识库管理与精选发布.md#旧知识库退役)。

2026-12-14：三组模型环境配置已接入，聊天四场景共用 `CHAT_*`，文档 / 查询共用 `EMBEDDING_*`，可选重排使用 `RERANK_*`；协议值为 `google` / `openai` / `siliconflow`，真实模式使用 `MODEL_MODE=remote`。配置、迁移与本批验证见[三组模型配置](./docs/implementation/T05T06三组模型配置.md)。

2026-12-10：普通聊天的有界原文摘录式摘要已完成本批验收，默认关闭；软件、隔离数据库、两端与四组真实上下文场景通过。累计9次真实HTTP包含1次保留的原超时，主规格已同步；不代表完整T07。启用、迁移、预算与局限见[长对话上下文与摘要](./docs/implementation/T07长对话上下文与摘要.md)。

面向 0–6 岁孩子家长的 AI 应用实践项目，采用 React + Vite、Tailwind CSS + shadcn/ui、Fastify 和共享契约包。

2026-12-10：已新增非知识 Google 聊天的城市搜索、Open-Meteo 天气预报及有限 Agent Loop，默认关闭；知识短卡路径保持原规则。配置、真实调用与两端验收见[天气工具与有限循环](./docs/implementation/T10T11天气工具与有限循环.md)。

当前已完成工程、认证、档案与会话基础，以及真实文字流和聊天交互：发送后直接进入双方消息列表，底部可继续输入；历史会话恢复消息并支持追问。Gemini 3.1 Flash Lite 的文字流、编辑重生成与历史续聊已验证，包含如实记录的上游失败，模型配置模板默认关闭，本机已显式启用。完整知识问答、通用上下文管理、正式建议保存与 Linux 尚未交付。进度见[实施计划](./docs/实施计划.md)，最新界面与验收见[模型与聊天实现及验收](./docs/implementation/模型与聊天实现及验收.md)，配置要求见[模型配置](./docs/implementation/模型与聊天实现及验收.md#模型配置)。

页面已使用 React Router 拆分，PC 左侧常驻显示新问题、真实最近会话、孩子档案及账号，手机通过抽屉展开侧栏；主区域保留极光光球。档案列表为独立页面，创建 / 编辑通过弹窗完成，提问区可快捷打开并保留草稿与对象；各任务仍有独立 URL，支持刷新与前进 / 后退。路由及实际验证见[页面与路由优化](./docs/implementation/页面与路由优化.md)。

## 本地启动

使用 Node.js **24.15.0**、pnpm **10.20.0** 和 Docker Compose。在项目根目录执行首次配置：

```sh
pnpm install --frozen-lockfile
cp .env.example .env
```

按 [T02 配置说明](./docs/implementation/T02认证与数据库.md#本地首次启动) 将 `.env` 中的数据库密码及认证密钥替换为随机值；已有 `.env` 时直接补齐配置。然后执行：

```sh
pnpm db:up
pnpm db:migrate
pnpm dev
```

打开 <http://127.0.0.1:5173>，点击“创建账号”，注册后使用邮箱密码登录。进入工作区后可创建孩子档案，也可直接使用临时背景记录问题；手动年龄跨日使用需确认，首次发送后本次背景固定，更换背景请新建对话。已有环境先执行 `pnpm db:migrate` 应用增量迁移。默认后端为 `127.0.0.1:3000`，前端通过 `/api` 代理连接。模型默认 `disabled`；设置 `MODEL_MODE=fixture` 并重启后端可运行明确标识的本地替身，无需 Key；测试阶段真实直连只要求有效 Key、型号与额度，不要求数据条款或免费资格确认标记，最新输入规则与配置迁移见[真实养育输入与数据出站](./docs/implementation/T06真实养育输入与数据出站.md)，当前行为见[当前实现与范围](./docs/implementation/模型与聊天实现及验收.md#当前实现与范围)。按 `Ctrl+C` 停止应用，`pnpm db:down` 停止数据库并保留数据卷。

`pnpm dev` 同时监听共享契约、前端和后端。需要分别调试时，在两个终端运行 `pnpm dev:backend` 和 `pnpm dev:frontend`；修改共享契约后需重启命令，或另开终端运行 `pnpm --filter @parenting/contracts dev`。

## 本地应用镜像

需要验证构建产物时，用 `compose.yaml` 与 `compose.local.yaml` 启动独立的容器项目。应用入口默认位于 `http://127.0.0.1:3300`，启动前单独迁移数据库。 [本地镜像启动与回退](./docs/implementation/T19本地应用镜像.md)

## Linux 交付

将 [.example.env](./.example.env) 和 [docker-compose.yml](./docker-compose.yml) 放入服务器独立空目录，用 `install -m 600 .example.env .env` 创建配置，填写 `DB_PASSWORD`。API 和 Web 默认使用 `latest`，首次部署执行下列命令。

```bash
docker compose up -d
```

日常重启已有容器用 `docker compose restart`，避免拉取新版。默认数据库镜像为 `pgvector/pgvector:1.0.0-pg18`。数据库、登录密钥和知识库原件分别保存在部署目录的 `./data/postgres`、`./data/auth`、`./data/library`。

**已有 PG17 部署请先备份并迁移。** 新配置不会读取旧命名卷，旧 `.env` 也不会自动更新。切换前请阅读[存储与升级说明](<./docs/implementation/T20T21 Linux交付.md#存储与升级>)。

首次自动迁移数据库表结构并持久化登录密钥。应用与迁移共用普通数据库账号 `parenting`，可以修改本库表结构。`docker compose ps -a` 中 `bootstrap` 显示 `Exited (0)`、db / app / web 显示 healthy 即启动完成。启动失败时先看 `docker compose logs bootstrap`，保留已有数据目录，核对配置后重试。

**Linux 版不会重放备份后的删除操作。** 恢复旧备份时，已注销账号和已删除资料可能重新出现。请先在隔离库核对和清理。

仓库根目录的 `compose.yaml` 和 `.env` 用于开发。默认使用离线模型，公开注册关闭。首次建号可将含 email、name、password 的 JSON 从标准输入传给 `docker compose run --rm -T app node dist/auth/create-account.js`。

同一域名按路径分流，开发和预览环境也使用这条规则。

| 请求路径 | 前置 Nginx 转发目标 |
| --- | --- |
| `/api` 和 `/api/*`，包括认证、健康检查和 SSE | `http://app:3000`，保留 `/api` 前缀和查询参数 |
| 其他路径，包括 `/`、`/ask` 和 `/assets/*` | `http://web:8080` |

现有 Nginx 容器接入 `parenting-simple_default`，沿用[转发规则](<./docs/implementation/T20T21 Linux交付.md#前置-nginx>)。Nginx 限定外部域名并保留 Host（含非默认端口），内部走 HTTP。后端忽略转发头，同一代理后的请求共享登录限流额度。重建后若上游 IP 变化，重新加载 Nginx。

首次部署无需额外脚本。[后续维护与备份](<./docs/implementation/T20T21 Linux交付.md#后续维护>)复用同一份配置。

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
| `pnpm check` | 依次执行格式检查、函数间距检查、类型检查、测试和构建 |
| `pnpm format` | 自动补齐函数间空行，并统一代码格式 |
| `pnpm format:check` | 检查 Prettier 格式，不修改文件 |
| `pnpm lint` | 检查函数间空行，不修改文件 |
| `pnpm lint:fix` | 自动修复函数间空行 |
| `pnpm typecheck` | 类型检查 |
| `pnpm test` | 运行测试 |
| `pnpm build` | 按包依赖顺序构建 |
| `pnpm db:migrate` | 显式迁移应用数据库；启动不自动迁移 |
| `pnpm test:integration` | 独立 `_test` 数据库的真实认证 / 归属测试，准备方法见 T02 说明 |

代码统一使用 Prettier：80 字符目标行宽、2 空格缩进、单引号、分号和 LF 换行；长字符串与 Tailwind 类名等不可直接拆分的内容可能超过目标行宽。ESLint 仅负责普通函数、导出函数、箭头函数 / 函数表达式声明和类方法之间的空行，不启用无关业务规则。修改后运行 `pnpm format`，验收运行 `pnpm check`。文档、OpenSpec、依赖锁文件、数据库迁移与生成产物不参与本次代码格式化。

编译继续使用 TypeScript 7.0.2（`typescript-native` 别名提供 `tsc`）；`typescript` 别名指向微软的 `@typescript/typescript6` 兼容包，仅为 typescript-eslint 等工具提供编译器 API，避免 TypeScript 7.0 缺少 JavaScript API 导致 ESLint 无法启动。

后端构建会先清空 `apps/backend/dist`，再编译并复制迁移文件。前端输出到 `apps/frontend/dist`。执行 `pnpm build` 后，在两个终端分别运行以下命令，即可打开 <http://127.0.0.1:4173> 检查构建产物：

```sh
pnpm start:backend
```

```sh
pnpm preview:frontend
```

Vite 预览仅用于本地检查。Linux 部署脚本已完成本机隔离演练，目标主机与真机验收见[第十七轮部署与自用](./docs/implementation/T18第十七轮部署与自用.md)。

## 项目结构

```text
apps/frontend/        React 前端与 Vite 代理
apps/backend/         Fastify 后端
packages/contracts/   共享 JSON Schema、类型与运行时校验
docs/                 文档索引、全局需求、技术设计与开发计划
docs/implementation/  阶段实现与验收说明
docs/acceptance/      结构化验收与联调证据
docs/screenshots/     页面与验收截图
openspec/             能力规格、变更与归档
tests/fixtures/       虚构业务验收样例
knowledge/sources/    待核查的公开资料候选
```

当前提供 `GET /api/health/live`，返回 `{"status":"ok"}`，仅表示进程可响应，不执行数据库查询。未知 API 返回 JSON 404；认证接口见 [T02 说明](./docs/implementation/T02认证与数据库.md#认证与私有接口)，档案与会话契约见 [T03 说明](./docs/implementation/T03档案与会话.md#接口与迁移)，业务 SSE 文字增量、编辑旧版本及最新验收见[聊天组件说明](./docs/implementation/模型与聊天实现及验收.md)，run 查询与取消见 [T06 说明](./docs/implementation/模型与聊天实现及验收.md#接口协议与迁移)。就绪检查尚未实现。

## 前端开发

- 路由入口位于 `apps/frontend/src/app.tsx`，认证与业务布局位于 `features/navigation`；`/login` / `/register` 独立于受保护业务页，不在一个工作区内按布尔状态切换所有页面。
- `/ask` 发送问题后直接进入 `/conversations/:id` 生成回答；会话内可继续输入，刷新和历史导航不重发；`/conversations` 浏览历史；`/children` 管理档案，创建 / 编辑使用有独立地址的弹窗；侧栏头像菜单提供退出及注销操作。深链接在开发与构建预览通过，Linux 的 SPA fallback 需随部署验收。

- 当前主题采用用户确认的蓝紫极光配色，新问题展示 CSS 珠光光球、组合提问区及五类话题示例；示例只填入草稿，保存仍使用真实档案和会话接口。登录 / 注册继续保留亲子共读插画双栏与手机表单结构，主题色统一调整，历史记录见 [登录页视觉记录](./docs/implementation/T02认证与数据库.md#登录页视觉更新2026-12-04)。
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

- [文档导航](./docs/README.md)：全局文档、阶段实现与验收证据索引。
- [开发约定](./AGENTS.md)：协作、OpenSpec 和提交规则。
- [需求梳理](./docs/需求梳理.md)、[用户流程](./docs/MVP用户流程.md)：产品需求与交互。
- [实施计划](./docs/实施计划.md)、[开发任务](./docs/MVP开发任务.md)：当前进度与验收要求。
- [T02 认证与数据库](./docs/implementation/T02认证与数据库.md)：注册登录、配置、迁移、接口和实际验证记录。
- [技术设计](./docs/技术设计.md)、[技术选型](./docs/技术选型与决策.md)：目标架构与选型决策。
- [OpenSpec 归档](./openspec/changes/archive/)：历史变更与验证记录。
