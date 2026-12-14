## Why

知识检索已独立配置向量和重排，但还读取聊天端点及绑定端点的生成授权文件。用户要求两段独立配置，已允许生成的命中资料应能交给当前聊天模型。

## What Changes

- 知识配置只读取向量、重排及检索参数。聊天配置独立控制实际生成。
- 生成用途按资料的允许状态判断，移除对聊天协议、端点和补充清单的依赖。
- 延续适龄、来源、依赖、来源状态、额度、流式保护及禁止生成状态。已有索引与历史引用继续按原身份读取。

## Capabilities

### Modified Capabilities

- `knowledge-retrieval`（T05 / T06 / T09）
- `model-provider-configuration`（T05 / T06）
