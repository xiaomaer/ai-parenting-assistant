## Why

T05/T08 日常回答实用性优化的六题中三题遇到 HTTP 502。T06 现有日志无法区分计划退避、重试收到响应头和最终回答成功。

## What Changes

补充脱敏耗时、响应类型、退避和重试响应事件。保留原有次数、额度、权限、服务和界面。

## Capabilities

### Modified Capabilities

- upstream-reliability 失败分类与脱敏诊断

## Impact

T05 / T06 后端统一 HTTP 层与回归测试，无迁移。
