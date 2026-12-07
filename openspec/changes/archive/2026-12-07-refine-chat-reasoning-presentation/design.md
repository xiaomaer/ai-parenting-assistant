# Design

## Context

`ChatMessageRow` 的 MessageHeader 缩进随正文 ghost 气泡有无变化。Google 适配器仅消费 textStream，业务 SSE、UIMessage 与结果均没有摘要；结果存储于现有 JSONB，历史上下文仅从 answerText 提取。

## Goals / Non-Goals

**Goals:** 去掉重复身份标签，统一三种状态的起点和节奏，端到端展示供应商公开返回的摘要并保留历史。

**Non-Goals:** 不请求或伪造完整原始推理链，不更换模型 / 供应商，不修改默认思考强度、额度或收费策略，不增加自动重试，不恢复旧版本 UI。

## Decisions

- 沿用现有主题色、字体和通用组件默认外观。官方 TraceLine 的 running 状态提供扫光；有摘要时组成 TraceCollapsible，正文开始或运行结束后自动收起，仍可手动打开。
- 聊天通过 providerOptions.google.thinkingConfig.includeThoughts 开启摘要，消费同一 fullStream 的 reasoning-delta 和 text-delta。忽略加密签名，不输出到浏览器或日志。没有摘要时不补造内容，固定演示保持既有完整块路径。
- 新增 reasoning.delta 事件，每片最多 2000 字，累计最多 10000 字。沿用 run / 版本 / 序号校验、checkText、最终复核及权限检查；撤回、停止、断线与失败同时清空摘要和正文。
- 最终结果增加可选 reasoning 字符串，旧结果仍合法；成功后保存到既有 JSONB，失败不保存。模型后续上下文继续只使用回答正文。
- SDK transport 映射 reasoning-start / delta / end，历史恢复为独立 reasoning part；展示时标注“思考摘要”。无工具调用的当前聊天以首个正文增量作为思考展示结束点，不增加虚构耗时。

## Risks / Trade-offs

- minimal 思考和简单问题可能没有摘要，保留自然等待回退，不为制造动画提高思考强度。
- 摘要属于临时输出，同样需要检查、终态确认和失败撤回；成功结果才持久化，旧背景 / 旧分支继续隔离。
- 默认输出预算同时约束模型输出，需验证摘要和正文正常结束、用量及截断；不静默增加额度。

## Validation

覆盖 provider 受控 HTTP 摘要 / 正文分离、无摘要、失败与用量；共享 schema / runtime、UTF-8 / 序号、SDK parts / 恢复、摘要撤回 / 停止 / 迟到、数据库历史及上下文排除。浏览器验证手机 / PC 的等待、摘要展开收起、成功 / 失败及输入，分别记录受控与真实模型结果，不重复 Linux 部署验收。
