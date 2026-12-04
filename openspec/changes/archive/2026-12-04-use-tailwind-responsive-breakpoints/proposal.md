# Proposal

## Why

用户已确认将自定义 `mobile` 变体替换为 Tailwind 内置断点与移动优先写法。当前页面仍通过 `max-width: 600px` 覆盖桌面样式，不符合最新约定。

## What Changes

- 删除自定义 `mobile` 变体，将窄屏样式作为无前缀默认值，用内置 `sm:` 在 640px 及以上切换宽屏布局。
- 601–639px 按用户确认采用窄屏布局；保留其余屏幕范围的间距、排版和默认组件外观。
- 同步当前开发约定、技术设计与验收记录；历史记录原样保留。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

无。已核对 `application-health` 全部需求与场景；健康接口、检测状态与重试契约保持不变。使用 `skip_specs: true`，不将样式实现方式写成业务规格。

## Impact

关联 T01 工程补充、T09 页面基础和 D16。仅影响前端页面布局、样式入口及中文文档；不新增依赖，不修改 shadcn/ui 组件源码、主题色、后端、模型或部署。
