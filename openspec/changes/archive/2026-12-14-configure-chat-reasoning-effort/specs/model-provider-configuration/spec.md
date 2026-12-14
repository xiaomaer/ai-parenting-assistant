# Spec Delta

## ADDED Requirements

### Requirement: 聊天组可配置推理强度

系统 SHALL 提供可选 `CHAT_REASONING_EFFORT`，由普通 / 知识回答、天气规划及摘录式摘要共用；缺失、空值或 default 时不传强度参数。显式值按协议和模型映射到 reasoning_effort、thinkingLevel 或 SDK 预算配置，不影响向量、重排及原请求预算，不自动换档。

#### Scenario: 共用显式强度
- **WHEN** 真实聊天组配置受支持的强度并触发场景 1–4（T06 / T07 / T10 / T11）
- **THEN** 各实际请求使用同一档位，日志 reasoningEffort 与请求配置一致，Google 原思考摘要开关保持。

#### Scenario: 默认、错误与不支持
- **WHEN** 未设置强度、填入非法值或配置已知不受支持的 Google 档位
- **THEN** 默认请求不出现强度字段且日志为 default；非法或已知不支持配置在出站前拒绝，错误不回显用户输入；其他上游不支持错误不静默降档。

#### Scenario: 非聊天组及关闭路径
- **WHEN** 使用 embedding / rerank、关闭模型或使用固定替身
- **THEN** 前两者不附加推理参数或强度日志；后两者不增加模型出站，原取消、额度和版本保护继续适用。
