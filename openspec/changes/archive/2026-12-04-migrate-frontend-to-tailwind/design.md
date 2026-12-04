# Design

## Context

动机见 [proposal.md](./proposal.md)。现有 React 19 / Vite 8 页面只有一个健康检查入口；`useConnection` 与 HTTP 请求层已分离，样式集中在 `globals.css`。项目没有既有组件库或导入别名。用户已确认 Tailwind CSS v4 + shadcn/ui，并要求保留当前视觉与交互。

## Goals / Non-Goals

**Goals:**

- 建立 Vite 编译、主题 token、`@/` 别名与 shadcn/ui 按需组件入口。
- 用工具类表达现有布局与 600px 响应式边界，保留焦点、禁用态和最小 44px 操作高度。
- 后续 T09 优先复用 `components/ui` 中的 shadcn/ui 组件；当前仅引入实际使用的 Button、Badge、Card。

**Non-Goals:**

- 不修改 hook、请求层、接口、数据、权限或状态机；不增加路由、表单体系或业务能力。
- 不接入数据库、模型、天气或部署；D08 / D09 及免费层出站边界继续沿用。

## Decisions

- 用户已从手写 CSS 与 Tailwind 组件方案中选择 Tailwind CSS v4 + shadcn/ui；daisyUI 不接入。
- Tailwind 使用官方 `@tailwindcss/vite` 插件与 CSS `@theme`，适配现有 Vite；不额外增加 PostCSS 配置。
- shadcn/ui 使用官方注册表的组件源码，主题通过 CSS 变量映射为 Tailwind token；新增组件由 `components.json` 指向相同目录与样式入口。
- 现有配色、字体、间距和响应式边界为迁移基准。全局 CSS 只包含导入、主题变量与必要基础规则，不保留页面选择器或用 `@apply` 重建原页面 CSS。
- 保留布局结构与中文文案；标题的连接状态颜色使用完整静态工具类映射，确保 Tailwind 能发现所有状态。
- 本次为实现迁移，`application-health` 原规格无需修改；`skip_specs: true` 只跳过增量规格，不跳过软件验证。

## Risks / Trade-offs

- [Preflight 与组件默认样式影响原布局] → 显式设置字体、行高、间距、边框、圆角和阴影，并在桌面 / 手机浏览器核对。
- [组件默认尺寸影响移动操作] → 重试按钮保留至少 44px 高度，并验证键盘焦点与禁用状态。
- [本地组件源码需要维护] → 在文档标明来源与使用入口，新增组件按需引入，避免第二套组件库。
- [现代 CSS 的浏览器要求] → 沿用 Tailwind v4 兼容范围，记录实际浏览器检查，不声称旧浏览器已验证。

## Migration Plan

1. 锁定依赖、接入 Vite 与别名，并从官方注册表引入组件。
2. 迁移现有页面与主题；更新中文选型、设计和使用说明。
3. 运行冻结安装、`pnpm check`、桌面 / 移动及连接状态回归，记录真实结果。
4. 检查通过后归档。无数据库迁移和部署；如需回退，只回退本次前端配置、源码、依赖与锁文件改动，不影响后端数据。
