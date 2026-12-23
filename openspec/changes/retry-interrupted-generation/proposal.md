## Why

T06 / T17 第十一轮 R06 首次生成在 HTTP 200 后出现流内错误，撤回后需要手动补测。

## What Changes

允许普通聊天与单题知识问答在首次生成的临时上游流错误后撤回并自动重试一次。保留原有检查与费用边界。

## Capabilities

### Modified Capabilities

- upstream-reliability：为流内临时故障定义有限例外。
- answer-streaming：复用 D08 撤回后重新生成。

## Impact

仅修改后端与测试。重试可能重复计费，不换供应商、不改网关、数据库和前端协议。
