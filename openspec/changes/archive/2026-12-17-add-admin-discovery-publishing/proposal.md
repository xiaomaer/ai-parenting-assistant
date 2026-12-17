# Proposal

## Why

当前「发现」共享资格可以通过知识清单配置，管理后台缺少供管理员编辑展示用途的入口，审核结果需要手动编辑 JSON。

## What Changes

- 在知识库资料详情显示发现用途状态，提供给有效资料的共享发布入口。
- 在知识库表单中填写站内发现许可、分类及使用依据，沿用资料版本预检与确认发布。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `category-discovery`：增加管理员对共享发现用途的编辑、预检与发布流程。

## Impact

对应 T14 / UF07。复用知识库现有接口、版本审批和索引流程，使用既有适龄分类。已有资料的展示范围由管理员实际发布操作变更。
