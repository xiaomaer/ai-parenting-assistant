# Proposal

## Why

现有整块输出、可修改背景及自制输入区不符合用户确认的标准聊天体验。用户要求接入官方 shadcn AI Elements 组成方式与 AI SDK React，实现真实文字增量、等待动画、复制及编辑重生成。

## What Changes

- **BREAKING** 按用户最新指令调整 D08：聊天正文使用模型真实文字增量，保留输入检查、滚动检查、最终全文复核及失败撤回，不再等待完整语义块才显示。
- 首次发送后固定本次背景，前后端同时拒绝修改；长期档案更新不改变该会话的背景快照。
- 官方 Message / Bubble / MessageScroller / InputGroup 与 `@ai-sdk/react` useChat，移除发送内容预览；增加等待动画、Markdown 流渲染和复制操作。
- 用户已确认：编辑从该轮重生成，原轮及其后消息留作旧版本、退出当前历史和模型上下文；并发旧页面编辑返回冲突。
- 关联 T06、T07 有界历史基础及 T09，不扩展知识检索、正式建议保存、长对话摘要或部署。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `answer-streaming`：文字增量协议、SDK 聊天状态、复制与编辑版本隔离。
- `profile-context`：首次发送后背景只读，长期档案不影响快照。

## Impact

涉及共享流契约、模型适配器、运行编排、消息版本存储及显式数据库迁移、会话修改接口、前端聊天与官方组件依赖。保留账号隔离、CSRF、幂等、免费额度及 D09 历史起点。
