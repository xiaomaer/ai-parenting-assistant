# Spec Delta

## MODIFIED Requirements

### Requirement: Embedding 表示必须完整匹配

系统 SHALL 使用当前配置的完整profile：provider为google或openai，model与dimensions来自向量配置，任务对与协议匹配，chunkingVersion=structure-v1、inputVersion=title-path-text-v1，并记录非默认服务基础地址。默认 Google 原配置继续使用 gemini-embedding-001 / 768 维及原文档、查询任务对，保持旧profile身份。未知或缺失字段 MUST 拒绝；文档与查询完整profile须一致，不能只比维度。向量须为对应维度、有限、非零的float32表示；实际服务返回后沿现有流程进行L2归一化。不保留fixture向量模型或任意旧profile转换。

#### Scenario: 同维度但不同模型
- **WHEN** 文档与查询维度相同，但供应商、模型、任务对、切分或输入构造版本不同（A07前置）
- **THEN** 拒绝混用；生成服务的fixture模式和手工测试向量不能被当作另一种生产embedding profile

#### Scenario: 无效向量
- **WHEN** 向量为空、维度不符、含非有限值、float32溢出或转换后全零
- **THEN** 拒绝输入，不在错误中泄露向量、正文或凭据

### Requirement: 持久片段与向量写入必须原子

业务运行和测试 SHALL 共用当前正式仓储，不在业务层要求随机测试库名、fixture profile或虚构来源前缀。测试设施 MUST 保持严格随机库与清理保护。完整显式迁移后，以当前来源、期望清单哈希及完整profile保存片段和向量；发布事务须重新核对来源及依赖，重复完整索引幂等，冲突或失败不留下半批结果。缺少必需数据库结构不得静默通过，也不隐式建表或转换旧数据。

#### Scenario: 库及资料边界
- **WHEN** 正式服务或隔离测试进入索引 / 搜索 / 引用
- **THEN** 两者使用同一仓储；测试辅助先限制目标库，业务入口仍核对清单、用途及当前配置的完整 profile，不凭虚构标签放宽来源批准

#### Scenario: 重放、冲突与失败恢复
- **WHEN** 重复完整索引、传入冲突向量、数量 / 维度无效或旧hash（B02 / B12前置）
- **THEN** 分别幂等或明确失败，事务回滚全部新写入，既有有效索引保持，不隐式重建或改写旧批准
