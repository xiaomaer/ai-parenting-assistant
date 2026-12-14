# Design

## Context

场景 1–4 已共用 ModelConfig，实际生成、规划与摘要分别调用 AI SDK。Google 正文当前请求思考摘要，但不设置强度；OpenAI 不传 reasoning_effort。SDK 对未知 Google 模型的自动推理映射可能使用不匹配格式，因此级别模型显式传 thinkingLevel。

## Goals / Non-Goals

只增加一个可选 env 和共同请求映射，重启生效，不自动提高强度、输出上限、预算、重试或并发；embedding / rerank 不增加推理参数。默认配置保持原行为，不新增服务或依赖。

## Decisions

- 接受 `default|none|minimal|low|medium|high|xhigh|max`；缺失和空值同 default。关闭及替身不校验不用的强度，真实模式错误信息只报变量和允许值，不回显输入。
- OpenAI 使用 `providerOptions.openai.reasoningEffort`，SDK 序列化为 reasoning_effort；模型具体支持范围由服务校验，不自动换档。
- Google Gemini 2.5 的已知预算模型使用 SDK 顶层 reasoning-to-budget 映射，禁止对不支持关闭的 Pro 使用 none；未知预算型号在显式配置时拒绝，不猜预算。其他 Google 型号显式传 thinkingLevel；只允许 Google 级别值，并按 SDK 已知能力集进一步校验。未知的新级别型号交给上游验证，不自动降档。
- 共用请求选项函数用于正文、天气规划及摘要；Google 原有 includeThoughts 行为独立保留，default 不传任何强度字段。
- `model.request.reasoningEffort` 记录实际请求的统一档位，default 表示未传；不能据此断言服务端内部推理程度。向量 / 重排日志不增加该字段，日志原有隐私允许列表继续适用。

## Risks / Trade-offs

- [模型不支持某档位] → 已知限制在启动阶段拒绝，其余上游错误按原故障契约处理，不自动切型号或降档。
- [高强度耗尽现有 2048 输出上限 / 1024 规划上限] → 保留有界失败与用量，不自动提高费用上限；文档说明需要按目标模型另行评测。
- [Gemini 2.5 模型在供应商侧改路由] → 本地 SDK 预算测试仅证明传输，真实模型行为不作保证，不使用真实凭据自动验证。

## Migration Plan

无数据库迁移。在本机 `.env` 自行添加 CHAT_REASONING_EFFORT 并重启；模板默认 default，旧环境不加变量保持原行为。删除变量或设 default 可恢复默认。
