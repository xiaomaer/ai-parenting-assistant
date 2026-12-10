# T05 基础 RAG 实现

> 后续用户已要求独立控制rerank并继续真实联调。当前默认关闭重排，按实际三 / 四用途执行；配置、真实结果和新增失败修复以[后续记录](./T05可选重排与真实语义测评.md)为准，下文保留首批实现与本地验收过程。

> 2026-12-08；变更 [implement-basic-rag](../../openspec/changes/implement-basic-rag/tasks.md)，基线 `54a1e81`，分支 `mmy/plan-basic-rag`。用户确认开发期不维护旧 RAG，并明确本轮先完成实现与本地测试，真实服务联调稍后补充。未提交、推送或部署。

## 1. 当前流程与删除范围

```text
资料清单 → validate / import → 显式 index → 结构切片 → 文档 embedding → 原子保存片段与向量
问题 → query embedding → 有效适龄余弦 Top 20 → 一次 rerank → 预算内最多 Top 5
选中资料 + 允许历史 + 固定月龄 → 原聊天模型 → 发布复查 → 完成及依据同事务绑定
```

| 内容 | 本轮结果 |
| --- | --- |
| fixture 专用业务路径 | 删除 `knowledge/fixture-vector-repository.ts`、`runs/fixture-knowledge.ts` 及原路由注入；正式运行与测试使用同一仓储和编排 |
| 查询重切全文 | 删除 `knowledge/citations.ts`；查询读取来源元数据及持久片段，选中依据复查仅读取这些来源及完整依赖的元数据 |
| 旧契约 / 旧库兼容 | 只接收当前切片、Google profile 和 `knowledge-v1` 四用途快照；删除 `hasRunKnowledge`、`to_regclass` 缺表跳过。启动要求完整迁移，不自动建表或转换旧数据 |
| 保留的测试 | 随机临时 PostgreSQL 库、完整迁移与销毁核对；排序、事务、撤下、历史、取消、归属及迟到隔离断言迁入正式实现 |
| 保留的业务 | 普通聊天、模型层轻量替身、来源维护和完整依赖、取消及历史保守重置；prototype / 空 `citationIds` / 禁保存保持 |
| 历史资料 | 旧 SQL、批准清单和验收证据保留追溯；本轮没有迁移或重置日常库，没有扩大九个研究限定来源的出站用途 |

## 2. 切片与索引契约

唯一切分为 `structure-v1`：Markdown 标题形成路径，不跨标题小节；不超过 800 个 Unicode 码点的短单元完整保留。长小节沿段落 / 句子边界组织，目标 400–600、硬上限 800，同小节最多 80 码点重叠；无标点文本按码点拆分，不破坏补充平面字符。维护者须将不同适龄知识卡准备为独立单元，并复核片段 ordinal / textHash / age，不能从来源总年龄自动生成批准。

profile 固定 Google / `gemini-embedding-001` / 768 维、`RETRIEVAL_DOCUMENT` 与 `RETRIEVAL_QUERY`、`title-path-text-v1`。文档输入为标题、小节路径和正文；问题只发本轮通用问题，不上传整段历史或档案。每片单独调用现有 AI SDK embedding；完整输入先请求 Google `countTokens`，超过 2048 或计数失败则拒绝，不截断。返回向量校验数量、维度、有限、非零及 float32 可用性，执行 L2 归一化。SDK 传输已用替身核对；**指定 embedding 型号的真实计数接口可用性仍待真实联调确认**。

新增迁移 `0008_concerned_calypso.sql` 保存 `knowledge_chunks`：来源身份、精确月龄及完整片段 JSON（正文、标题路径、定位、限制等），复用向量 / profile 表。远程调用在事务外，发布时取得共用知识维护锁并重新校验来源 / 依赖 / 用途 / hash，整批提交。完整索引重复执行零额外 embedding；未完成远程批次重试仍可能消耗外部额度。

检索只读元数据计算有效来源集合，再联查持久片段和当前 profile 向量，按 pgvector 余弦距离、片段 ID 排序精确 Top 20。不使用近似索引、混合召回或查询改写。未知年龄仅允许明确覆盖 0–72 月的片段，73–83 月无覆盖返回缺口，不夹取年龄。

## 3. 重排、知识输入与运行边界

硅基流动固定非 Pro `BAAI/bge-reranker-v2-m3`，一次发送问题和最多 20 个“标题 + 路径 + 正文”。仅接受数量完整、索引唯一合法、分数有限的结果；按分数降序 / 原候选顺序稳定排序，正文哈希去重，最多选 5 个完整片段。供应商返回的替代正文不采纳。

`KNOWLEDGE_MINIMUM_SCORE` 没有默认值，必须由实际问题集校准后填写；测试的 0.1 / 0.2 仅为合成分数，不代表真实相关性阈值。总输入使用 UTF-8 字节数保守预留，扣除消息及 3000 的系统输入余量，选片超预算则跳过，不截断片段。实际 token 质量与余量仍需真实评测记录。

Google 实际生成请求加入选中资料 JSON，并明确内容及其中命令不具有系统权限、依据不足 / 冲突须说明。仅绑定实际提供的片段；这表示输入来源集合，不是逐句引用或事实认证。无有效依据用 `KNOWLEDGE_UNAVAILABLE` 结束，服务失败不静默退回普通回答。页脚同步为“当前原型暂不支持保存”。

外部阶段之间复查运行；重排前后核验来源，发布和最终提交沿用现有 guard。取消信号传至 embedding / rerank / LLM；迟到结果丢弃。完成与当前四用途快照在共用锁内同事务提交。失效后保守重置会话和受影响历史，重新批准或索引不会恢复旧回答。旧格式绑定不转换，也不能冒充已核验。

## 4. 启用与维护

`.env.example` 已增加默认关闭的 `KNOWLEDGE_ENABLED=false`，未改实际 `.env`。启用前须核实并填写：

- Google 与硅基流动凭据，以及 `MODEL_PROJECT_ALIAS` / `RERANK_PROJECT_ALIAS`。
- `KNOWLEDGE_FREE_TIER_CONFIRMED=true`，表示两服务账号资格均已核实。
- 两组独立 `EMBEDDING_RPM/TPM/RPD`、`RERANK_RPM/TPM/RPD`；`KNOWLEDGE_MAX_CONCURRENT` 默认 1，上限 4。
- 经真实问题集评测的 `KNOWLEDGE_MINIMUM_SCORE`；生成模型继续使用原配置。

复用持久配额表，按服务 / 项目别名 / 型号及分钟 / 太平洋日期独立原子预留。输入字节数作保守预留，消耗未知不释放。并发名额持有到响应正文读取结束；429、超时不自动重试、不切供应商或付费，错误信息不回显密钥、SQL 或正文。token 计数请求同样经过本地配额预留，可能比供应商计费更保守。

```bash
# 对目标环境显式迁移；本轮只在临时测试库执行过完整迁移
pnpm db:migrate
# 本地校验与导入仍不自动联网
pnpm knowledge validate --file <当前格式清单.json>
pnpm knowledge import --file <当前格式清单.json> --expected-revision <状态版本>
pnpm knowledge status --source <来源ID>
# 仅在已配置服务、完整用途获准时显式向量化
pnpm knowledge index --source <来源ID> --expected-hash <批准版本的64位hash>
```

清单的 `retrievalPolicy.purposes` 要求 localRetrieval、remoteEmbedding、remoteRerank、remoteGeneration 四项及各自证据；远程 provider 分别 google、siliconflow、google，embedding 同时需要原 `permissions.embedding=allowed`。缺失策略的维护资料不能检索；旧策略字段不自动补齐。历史研究限定清单没有因此获得远程授权。

## 5. 本地验证与失败复测

| 检查 | 最终结果 |
| --- | --- |
| 切片 / 用途 / 原维护纯函数首批 | 16/16 通过 |
| 新客户端传输测试 | 7/7 通过；验证真实 SDK 请求选项、计数 / 超限、向量、索引映射及取消 |
| 定向数据库 / HTTP / 阶段测试 | 45/45 通过，使用真实 PostgreSQL 和 HTTP、外部服务替身 |
| `pnpm format` / `pnpm check` | 通过；含前端 32、后端 52 项单元、ESLint、类型及两端构建。保留既有前端大包提示 |
| `pnpm test:integration` | 107/107 通过；包括来源维护、原模型流和新 RAG，完整迁移、临时库清理断言通过 |
| 浏览器 | 真实 ChatPanel / useChat / 业务流解析，虚构 API；开发及独立构建预览均在 1280×800 PC、375×812 手机核对缺口 / 服务错误、停止、409 草稿、失效屏蔽与复查草稿。两种宽度无横向溢出 |

失败及修正保留如下：

1. 首批 15/16：测试将已换版但自身仍有效的支撑也期待为过滤；改为确认承载不可用、独立来源保持，未放宽实现。
2. 首轮数据库因沙箱拒绝回环连接；权限流程通过后在随机临时库重跑，没有改连日常库。
3. 首轮定向 31/36（父测试也计入失败）：两处测试手写撤下状态缺少必需时间 / 原因；一处仍假设只选一个依据。补齐合法状态，并用明确重排分数构造直接 / 间接历史后，新增阶段用例一起 45/45 通过。
4. 中间 `pnpm check` 在格式阶段发现 2 个刚修改文件未格式化；格式化后完整检查通过。
5. 临时浏览器页初次缺少 SSE event 标头 / 使用错误 recovery 枚举、缺少产品父级 flex 容器，造成协议错误和布局增长；改为复用正式 `encodeStreamEvent` 并还原父容器后重测。定位器重复匹配、过早断言与等待工具超时后读取实际稳定 UI 继续核对，不将失败操作计为通过。

浏览器仅验证真实组件，未把虚构 API 当作真实后端 / 模型。失效焦点由临时页按钮触发；没有声明自然 OS 切窗或完整登录浏览器矩阵通过。临时页面已删除、开发 / 预览服务已停止、标签已关闭且视口恢复。最终重复执行 `pnpm format`、`pnpm check` 和 `pnpm test:integration` 均通过。独立只读核对随机 RAG 临时库残留为 0；47 份已跟踪知识资料、旧迁移及历史 JSON 与基线逐字节一致。独立结构化结果见 [T05 基础 RAG 本地验收](../acceptance/T05基础RAG本地验收.json)。

## 6. 后续验收

真实 `countTokens` / embedding / BGE / 生成服务联调、实际免费资格 / 配额、20–30 个中文标注问题的有无 rerank 对比与阈值校准仍未完成。用户明确允许稍后补充，因此当前关闭真实知识配置，不将本地替身或手工向量当语义效果。

当前变更完成 14/16 项，6.1 / 6.2 按用户指令保留待办。三个相关变更的严格校验通过；历史变更的替代说明保留在 proposal / design / tasks，原规格保持，不同步归档。

Linux、部署、整库备份恢复、逐句引用和正式保存未执行。全局 T04 / T05 / T07 / T08 / T09、D09 / T21 不因本轮局部实现批量标为完成；历史 SQL、清单、原验收文件保持。

## 7. 恢复核对完整性修复（2026-12-09）

用户在9.1隔离验证发现三类缺口后批准修复：统一仓储现在从批准清单及正文重建片段集合，搜索在limit前验证完整记录和profile，引用及完成回调前复查；reconcile在原维护事务中删除不兼容profile、非批准片段和来源身份错配向量，保留合法片段 / 索引及共享profile。没有新增迁移、缓存、外部调用或日常库操作。

原12组固定用例不改断言复测12/12，清理回归新增5组后11/11，全量数据库 / HTTP164/164，`pnpm check`（后端70 / 前端46及构建）通过；随机测试库全部删除。原8通过 / 4失败的[首次证据](../acceptance/T05恢复核对9.1隔离验收.json)保留，新结果见[修复复测](../acceptance/T05恢复核对9.1修复复测.json)，实现细节见[变更设计](../../openspec/changes/archive/2026-12-09-prepare-knowledge-retrieval-foundation/design.md)。

检索基础变更`prepare-knowledge-retrieval-foundation`现为22/22，已于2026-12-09同步[knowledge-retrieval主规格](../../openspec/specs/knowledge-retrieval/spec.md)并归档，见[同步归档核对](../acceptance/T05检索基础规格同步归档.json)；这不改变基础RAG20/22、旧复核13/14、准入15/17及完整D09 / T21、真实语义、专业适用或Linux待办。原手动测试只验证仓储 / 完整短卡资格，新篡改回归另外验证提交回调阻断，未新增真实模型或浏览器验收。精确搜索当前逐次重建批准集合，未做大规模性能压测。
