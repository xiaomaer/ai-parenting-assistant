## Why

切换会话会取消正在生成的回答，用户只能重新提问。等待资料检索时，用户希望能查看其他会话，回来后直接阅读原问题的回答，避免重复请求和额外消耗额度。

## What Changes

新版聊天显式请求后台执行。返回、刷新或短暂断网后继续查看原回答，侧栏提醒进度与未读结果。

## Capabilities

### Modified Capabilities

- answer-streaming：分离运行与订阅生命周期。

- agent-loop、upstream-reliability、knowledge-retrieval、conversation-context：明确断线终止仅适用于旧客户端。

## Impact

涉及运行路由、聊天消息和最近会话。保留旧客户端断线终止行为及原额度、撤回与授权边界。
