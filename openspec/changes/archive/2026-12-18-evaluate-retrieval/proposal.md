## Why
T05 旧六题仅保留文章分数，不能衡量直接证据损失。需要在同一资料版本下定位召回遗漏、排序靠后与准入拒绝，避免根据文章命中率直接放宽门槛。
## What Changes
增加独立评测入口、标注、逐题脱敏追踪和指标，按 T05 智能检索方案第 3、6 节进行同批对照。不修改问答。
## Capabilities
### Modified Capabilities
- knowledge-retrieval: 离线片段评测。
## Impact
涉及后端测试工具与 T17 验收，无迁移、浏览器或部署变化。
