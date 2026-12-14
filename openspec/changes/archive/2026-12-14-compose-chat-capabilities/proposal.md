## Why

知识模式当前会跳过天气和会话摘要，开启知识库后无法在同一轮回答天气与育儿问题。用户批准让同一轮按需使用知识、天气和摘要，两项开关独立生效。

## What Changes

- 天气按本轮需求触发，可与知识问答组合。用服务端固定内容展示预报。
- 摘要按历史窗口触发，在普通和知识生成中复用，只整理合格用户消息。
- 摘要、天气规划与回答共享模型请求上限，保留最终生成名额。

## Capabilities

### Modified Capabilities

- `conversation-context`（T07 / T16）
- `agent-loop`（T10 / T11 / T16，关联 T05 / T09）
- `answer-streaming`（T07 / T09）
