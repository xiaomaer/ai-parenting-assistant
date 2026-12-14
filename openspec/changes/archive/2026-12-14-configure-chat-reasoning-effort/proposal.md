# Proposal

## Why

当前三组连接可配置，但聊天组未开放推理强度，无法通过环境变量调整或从日志确认请求档位。用户已批准新增统一 `CHAT_REASONING_EFFORT`，由场景 1–4 共用并记录日志。

## What Changes

- 新增可选强度变量，缺失、空值或 `default` 时不传强度，保留供应商默认。
- OpenAI 映射为 reasoning_effort；Google 级别模型使用 thinkingLevel，Gemini 2.5 预算模型复用当前 SDK 的 reasoning-to-budget 适配。
- 显式校验档位及已知 Google 能力，不把 unsupported 静默转换为其他级别；请求日志包含请求档位，向量与重排不受影响。
- 更新模板、中文配置规范、传输和日志测试，不修改本机 `.env`、输出上限、额度或实际启用状态。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `model-provider-configuration`：聊天组统一推理强度、协议映射和默认语义。
- `upstream-reliability`：允许模型请求日志记录显式请求的推理档位。

## Impact

关联 T06 / T07 / T10 / T11；改动限于后端聊天配置、三个模型调用入口和已有日志。复用 AI SDK 及当前供应商适配器，不新增依赖、前端或数据库迁移；真实供应商验证另列，不自动出站、付费或部署。
