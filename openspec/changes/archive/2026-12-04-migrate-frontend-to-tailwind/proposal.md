# Proposal

## Why

当前工程预览页使用集中维护的手写 CSS，尚无通用组件基础。用户已确认将方案与实现一起迁移到 Tailwind CSS v4 + shadcn/ui，供 T01 工程补充及后续 T09 页面复用。

## What Changes

- 通过官方 Vite 插件接入 Tailwind CSS v4，将当前页面布局、响应式及交互状态迁移到工具类。
- 从 shadcn/ui 官方注册表按需引入 Button、Badge、Card，在本地维护组件源码与主题 token。
- 配置组件生成入口和 `@/` 导入别名，保留原有中文文案、配色、桌面 / 移动布局及真实连接检测。
- 更新技术选型、技术设计、实施计划、开发任务与 README。
- 非目标：认证、问答、数据库、模型调用、部署及视觉重设计。

## Capabilities

### New Capabilities

无。本次为样式工具与组件实现迁移，不新增业务能力。

### Modified Capabilities

无。已完整核对 `application-health`，连接状态、超时、重试、响应校验和未知 API 行为均保持原契约；本变更使用 `skip_specs: true`，不为实现细节新增规格。

## Impact

- 关联 T01 工程基础和 T09 后续界面；回归验证现有 A07 的公开契约与开发代理子项，不视为完整 A07 通过。
- 影响 `apps/frontend`、根锁文件、相关中文文档及本变更记录；不修改后端与共享 HTTP 契约。
- 新增 Tailwind 构建依赖、shadcn/ui 组件所需依赖与本地组件源码；精确版本以实际安装锁文件为准。
- 验证冻结安装、类型检查、已有测试、构建，以及桌面 / 移动和连接成功 / 检测中 / 失败重试的浏览器表现。
