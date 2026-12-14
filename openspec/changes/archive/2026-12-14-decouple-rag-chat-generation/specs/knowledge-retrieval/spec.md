## MODIFIED Requirements

### Requirement: 用途必须逐项明确且依赖完整

系统 SHALL 独立记录 localRetrieval、remoteEmbedding、remoteRerank、remoteGeneration 的依据、供应商记录、日期和复核。索引按本地检索和向量用途核对，知识运行按所需用途核对。向量与重排用途仍核对实际协议。生成用途 MUST 已允许，供应商记录作为审阅信息。缺失、未知、拒绝、依赖版本或哈希失配 MUST 阻断对应处理。系统 MUST 保留完整短卡、适龄、阈值和来源有效性要求。

#### Scenario: 旧清单与独立用途
- **WHEN** 缺少当前策略，或只有本地用途获准（A04 前置）
- **THEN** 原维护记录可追溯，只有满足对应步骤用途要求的资料可进入索引、问答检索或引用。

#### Scenario: 支撑用途拒绝
- **WHEN** 承载来源获准，但完整依赖存在缺失、用途拒绝或身份失配（B02 / B11 前置）
- **THEN** 排除对应承载，历史按其记录的用途集合核验。

## REMOVED Requirements

### Requirement: 知识生成目的地补充授权

**Reason**：由独立聊天配置处理已允许生成的命中资料，移除绑定聊天端点的补充清单。

**Migration**：移除旧变量即可，保留资料版本、向量及历史引用。
