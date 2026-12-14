# Proposal

## Why

当前聊天、摘要与天气规划绑定 Google，向量与重排地址、型号写死，无法使用用户提供的服务 URL、Key 和模型名。用户已确认按三组配置覆盖七个场景，并明确协议值为 `google`、`openai`、`siliconflow`。

## What Changes

- 聊天组覆盖普通回答、知识增强回答、天气工具规划和摘录式摘要，共用协议、URL、Key、型号；向量组覆盖文档和查询，重排组独立可选。
- 新增 `MODEL_MODE=remote`，保留关闭、替身及旧 Google 配置的读取；新组完整配置独立生效，不从其他新组隐式继承凭据。
- 聊天与向量支持 Google 原生和 OpenAI 协议，重排支持现有硅基流动格式；接入继续使用 AI SDK 与现有受控传输。
- 根据向量模型、维度和服务身份隔离索引，保留来源用途、权限、取消、版本和额度边界。
- 更新 `.env.example`、配置规范及必要协议、数据库迁移和测试；不修改本机 `.env`，不自动出站或部署。

## Capabilities

### New Capabilities

- `model-provider-configuration`：三组模型服务端配置、协议路由、索引身份、旧配置迁移与安全失败。

### Modified Capabilities

- `answer-streaming`：增加 remote 真实接入，保留旧模式与出站边界。
- `agent-loop`：天气规划允许共用 OpenAI 协议模型，原循环和知识隔离不变。
- `conversation-context`：普通聊天摘录式摘要允许共用 OpenAI 协议模型，原触发条件不变。
- `knowledge-retrieval`：将固定 Google / 768 维的完整 profile 要求扩展为配置身份，保留默认旧 profile、完整匹配与非法向量拒绝。既有 D08 / D09 继续适用。

## Impact

- 关联 T05 / T06 / T07 / T10 / T11，以及 D08 / D09；范围以本次配置改造为限，不宣布这些父任务整体完成。
- 后端模型、摘要、知识客户端和索引、来源用途、运行记录与行动保存；共享 SSE 类型及前端解析；显式数据库迁移。
- 增加与现有 AI SDK 版本兼容的 OpenAI 协议适配依赖；不新增供应商账户、基础设施、网页设置或在线切换。
- 真实 API 和 Linux 部署验收与本地替身、数据库验收分开记录，不自动选择真实模型或启用付费。
