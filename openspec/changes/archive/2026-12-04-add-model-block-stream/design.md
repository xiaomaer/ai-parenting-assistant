# Design

## Context

沿用技术设计第 5–8 节及 proposal.md。已有会话 version 和档案 version，但尚无 run / 额度表和 SSE；Fastify 私有 scope 已负责 Origin、CSRF 与账号校验。

## Goals / Non-Goals

**Goals:** 在一个 Fastify 进程内实现可持久恢复的 S2 原型，验证费用、权限及取消边界。

**Non-Goals:** 不提前实现 T05 检索、T07 历史摘要、T08 完整知识与安全复核、T12 行动保存；不宣称本地规则保证养育正确性。真实 API 与免费资格单独验收。

## Decisions

- 模式为 disabled（默认）、fixture、google。Google 使用显式 provider 实例及 Output.array / elementStream，maxRetries=0，单步且无工具；替身为固定块，界面持续标记。不透传原始 token 或 provider 错误。
- 按既定 S2 通用虚构资料演示，服务端白名单场景 ID 映射到固定提示，界面预览完全相同的文本；不将自由正文交给关键词匿名器，不宣称匿名化已完成。
- runs 保存 owner、发起 session、conversation / profile 版本、操作 ID / 请求哈希、状态、deadline、模式与结果；model_quota_buckets 保存项目别名 / 模型 / 窗口和保守预留。以项目事务锁串行准入，保证并发限额，原子预留 RPM / TPM / 太平洋 RPD，真实 token 使用另外记录而不返还不确定消耗。替身使用独立项目别名，不占 Google 账。
- POST /api/conversations/:id/runs 首次成功返回 SSE，重复返回既有 JSON 状态；GET /api/runs/:id 及 GET /api/conversations/:id/runs/latest 只查询，POST /api/runs/:id/cancel 幂等。GET /api/model-config 返回无密钥模式、可用性及白名单场景。
- Fastify 仅 reply.send(Node Readable) 一条流发送路径；async generator 拉取自然背压，业务事件编码前运行时校验。响应关闭取消数据库状态并中断；定时检测数据库取消 / 登录 / 版本，检查点在每块发布与最终事务中。关闭服务先中断 run。数据库 deadline 提供跨进程失效兜底，不自动重放。
- 最终全文复核以结构、块序号、长度、本地边界、无伪造引用及重复检查为限；失败撤回全部块。S2 final 明确 prototype=true / saveAllowed=false，T08 以后再完成业务复核。
- 前端 POST fetch 增量解析 UTF-8 / CRLF / 多行 data，限制事件大小；以 run ID、版本和事件序号拒绝重复或迟到事件，仅 final+completed 成功。中断清理旧 effect，断线查询不生成；不自动滚动。

## Risks / Trade-offs

- 免费控制台状态无法仅从 Key 证明 → google 必须显式配置资格确认及项目限额，未确认不发请求。
- 请求已发后可能无法确认消耗 → 保留预留，记录实际已知用量，不重试。
- 本地规则不等于完整 T08 → 持续呈现原型限制、不开放正式建议保存，真实质量留给后续集成。
- 数据版本与取消竞争 → 同一事务锁定 run / 会话 / 档案 / 发起 session；检查后发布仍存在网络交付时差，界面在取消后忽略正文并撤回。

## Migration Plan

生成增量 SQL；独立测试库验证旧库升级、空库及重复迁移，再显式应用本地开发库。保留既有资料。回退应用时先禁用模型；新表不自动删除，不在启动时迁移。

## 用户修正后的聊天设计（2026-12-04）

本节替代此前“业务页固定场景演示”的范围：该界面不符合用户预期。保留原有 run / SSE / 配额机制，业务入口改为发送用户通用消息，早期 scenario 仅保留给既有测试与诊断使用。

- runs 增加 inputText；conversations 增加 historyStartAt。GET conversations/:id/messages 分页返回当前账号历史轮次（包括失败状态）；旧演示不冒充原问题回答。新会话发送后通过一次性路由状态启动首轮，操作 ID 固定为会话 ID；刷新 / 历史不自动重发。
- 模型收到当前用户显式发送、规范化并通过敏感输入规则的文本，及同版本、同起点以后的最近完整成功聊天对。只接纳有限轮次和字节预算，不自动带入昵称、年龄档案或其他会话。出站预览与实际使用同一整理函数；规则不是匿名化保证。
- 页面采用既有蓝紫极光主题：用户消息靠右，助手消息靠左，顶部紧凑展示对象与年龄管理；下方保持输入、发送 / 停止，历史消息区域滚动。首页光球保留，通用组件外观保持默认。
- 根据图 3 将本机显式配置改为 gemini-3.1-flash-lite、15 RPM / 250000 TPM / 500 RPD。单轮预留输入扩大至 16384，输出 2048；输入与历史总字节另行限定，仍只允许一次 HTTP。真实验证使用通用问题与追问，替身 / 真实结果分别记录。
- Gemini 结构化输出优先使用其支持的 JSON Schema 约束；记录脱敏结束原因与错误类别用于定位，原始凭据与私有正文不记录。错误、撤回与取消仍以原状态机处理，不降低 D08 / D09。
