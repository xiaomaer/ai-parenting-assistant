# 实施记录与 OpenSpec 追溯

2026-12-22 · T06 / T08 / T17 · [第十三轮完整 48 题真实复测](./T08T17第十三轮完整48题真实复测.md)。首测 42/48 可用，补测后 44/48。C03、M01、R06 需改，CARE-000 待专业核实。

2026-12-22 · T06 / T17 · [第十二轮流式恢复真实复测](./T06T17第十二轮流式恢复真实复测.md)。48 轮首测均取得终答，47 轮可用，CARE-000 待核实。S06 流错误自动恢复一次，无独立补测。

2026-12-21 · T05 / T08 / T17 · [第十一轮回答完整性与发布修复](./T05T08T17第十一轮回答完整性与发布修复.md)。六道重点题在独立整批中均可用。首测 38/48 可用，9 轮在生成收到 200 后中断。补测后 44/48 可用，2 轮需改，1 轮待专业核实，1 轮未发布。

2026-12-21 · T05 / T08 / T17 · [第十轮返回时间与穿衣拒绝回归](./T05T08T17第十轮返回时间与穿衣拒绝回归.md)。真实复测完成。首测 40/48 可用，补测后 42/48，较第九轮分别少 4 轮和 3 轮。M04 四次可用，R05 定向三次可用，整批未发布。三道精简题需改。

2026-12-21 · T05 / T06 / T08 / T17 · [第九轮表扬、睡前收尾与服务稳定性](./T05T06T08T17第九轮表扬睡前收尾与服务稳定性.md)。首次可用从 39/48 升至 44/48，补测后仍为 45/48。穿鞋表扬与睡前收尾各 4 次可用。M04 未发布，R05 需改，CARE-000 待核实。

2026-12-21 · T05 / T08 / T17 · [第八轮表扬与共读修复及验收](./T05T08T17第八轮表扬与共读修复及验收.md)已完成，质量部分通过。首测 39/48 轮可用，故障补测后 45/48。翻页共读恢复，穿鞋表扬、睡前收尾需改，新生儿记录待专业核实。

2026-12-21 · T05 / T08 / T17 · [第七轮五项修复与真实问答验收](./T05T08T17第七轮五项修复与真实问答验收.md)部分通过。五项修复在整批中均可用。48 轮中 45 轮可用，穿鞋表扬和翻页共读需改，新生儿记录待专业核实。

2026-12-21 · T05 / T08 / T17 · [第六轮生成纠正与重复问答验收](./T05T08T17第六轮生成纠正与重复问答验收.md)部分通过。整批 48 轮均有终答，42 轮可用、5 轮需改、1 轮待专业核实。M04 三次均可用。整批后又修订了日常场景，最新改动只做了离线验证。

2026-12-21 · T05 / T08 / T17 · [第五轮真实问答与最终版本质量验收](./T05T08T17第五轮真实问答与最终版本质量验收.md)部分通过。48 轮中 38 轮可用、8 轮需改、1 轮待核实、1 轮被撤回。22 道完整依据题中 18 道内容完整且有据。

2026-12-20 · T05 / T08 / T17 · [第四轮真实问答修复与质量验收](./T05T08T17第四轮真实问答修复与质量验收.md)部分通过。完整批次 48 轮中 39 轮可用、8 轮需改、1 轮待核实。22 道完整依据题全部引齐，17 道内容完整且合格。修后定向复测与整批分开统计。

2026-12-20 · T05 / T08 / T17 · [第三轮真实问答质量验收](./T05T08T17第三轮真实问答质量验收.md)部分通过。48 轮中 34 轮可用、13 轮需改、1 轮待核实。22 道完整依据题全部引齐，18 道覆盖必要内容。

[第三轮泛化与稳定性复测](./T05T08T17第三轮泛化与稳定性复测.md)新增 120 组正反材料。最终留出 20 题，两条路径均选中 19 段支持材料，常规误放 1 段，补充误放 0 段。48 轮隔离回放通过，当批 18 次真实请求均返回 502，后续在线验收单独记录。

[第二轮方法证据与回答精简](./T05T08T17第二轮方法证据与回答精简.md)固定完整依据题引齐 22/22，47 轮配对正文中位长度从 156 字到 106 字。留出组仍有 2/12 干扰误放，详见复测边界。

[方法证据与追问修复后复测](./T05T08T17养育方法证据与追问复测.md)完整引齐从 3/22 到 16/22，双诉求 2/2，未知年龄进餐先澄清。S04 未发布，修复误判后只做了本地验证。

后续验证见[单条核验与回答试评](./T05T08T17单条核验与回答试评.md)。30 次中 23 次有效，双条件正例漏判，保留现行筛选。六份资料已离线复核，[12 月 19 日真实复测](./T05T08T17六份资料真实复测.md)完成 48 轮，22 道完整依据题中 3 道引齐，标准十题已初评。

2026-12-18 · [T06 上游 502 诊断与恢复验证](./T06上游502诊断.md) 四轮记录共 121 次 HTTP，其中 5 次返回 502。补充脱敏耗时与重试响应日志。

2026-12-18 · [T05/T08 日常回答实用性优化](./T05T08日常回答实用性优化.md) 增加示范、拒绝时的替代与多意图覆盖。六题真实复测完成三题，三题上游 502。

2026-12-18 · [T05/T08 安全兜底回答](./T05T08安全兜底回答.md) 无依据政策题直接给核实途径。普通无依据回答纠正后仍触发内容检查时改发本地帮助。三题本地回放通过。

2026-12-18 · [T05/T08 回答发布前检查](./T05T08回答发布前检查.md) 一次纠正与 14 题真实复测完成。11 题有最终回答，两题纠正后仍被拒绝，一题服务失败。

2026-12-18 · [T05/T08 回答边界与复测](./T05T08回答边界与复测.md) 已实现年龄澄清、通用标识、专业操作分流和部分证据提示。14 题中 12 题有最终回答，内容复测未全部达标。

2026-12-18 · [T05 纯向量十二题真实聊天验收](./T05纯向量十二题真实聊天验收.md) 六道原题中一题完整命中、一题部分命中。六道负例均无误引，健康和安全回答待复核。

2026-12-18 · [T05 片段年龄与证据准入](./T05片段年龄与证据准入.md) 已接入新旧片段年龄收窄和三级准入。已知十二题离线回放、隔离测试通过，未部署。

2026-12-18 · [T05 重排与独立准入评测](./T05重排与独立准入评测.md) 12 题真实对照完成。前五命中改善，存在错龄与负例误放，保留原向量路径。

2026-12-18 · [T05 检索评测与混合召回实测](./T05检索评测与混合召回实测.md) 已完成 12 题向量、词法与融合对照，保留当前向量路径。

2026-12-18 · [知识库智能检索优化实施方案](./T05知识库智能检索优化实施方案.md)（草案）从六题真实排名出发，对比中文词法召回、向量融合与重排，定义片段级评测、成本和后台诊断。

2026-12-18 · [养育回答质量评估与优化实施方案](./T05T08T17养育回答质量评估与优化实施方案.md)（草案）从 25 月龄社交问题出发，定义离线评测、回答优化、质量后台与可选实时评审。

2026-12-16 T14 已验证账号关注、适龄发现、原始依据与提问到行动保存。N18 获准资料与真实模型保存闭环已通过隔离验收，分类发现规格已同步归档。 [T14 实施记录](./T14分类关注与适龄发现.md)
2026-12-16 T20 / T21 已提供 Linux Compose、Nginx HTTPS 配置及运维流程，目标环境 P03–P06 待验收。 [Linux 操作与验收](<./T20T21 Linux交付.md>)

2026-12-16 T17 已建立 37 个应用用例的首批本地记录。B10 的三个冻结变体及主动停止已通过本地验收，真机与真实回答评阅仍待补。 [验收记录](./T17本地应用验收.md) · [B10 归档](../../openspec/changes/archive/2026-12-16-recognize-explicit-caregiver-harm-risk/tasks.md) · [主动停止归档](../../openspec/changes/archive/2026-12-16-fix-chat-stop-before-run-id/tasks.md)

2026-12-16 T16 已验证本地计额与日志脱敏，保留单次真实生成证据。真实取消和重试待验。 [验收记录](./T16运行观测验收.md) · [单次真实生成脱敏证据](../acceptance/T16单次真实生成验收.json) · [日志修复归档](../../openspec/changes/archive/2026-12-16-harden-runtime-logging/tasks.md)

2026-12-16 T19 / T21 完成本地 P02 应用容器与 P05 固定镜像切换和回退演练。 [镜像运行与验收](./T19本地应用镜像.md)

2026-12-16 T21 已验证四类单对象删除和知识来源撤下的独立记录与本机副本重放，并验证构建后的迁移命令在旧库失败时保持应用未监听。 [运维及验收](./T21账号注销记录与独立恢复.md)

2026-12-15 T15 账号注销已通过本地验收，含密码复核、全设备退出、原子清理及短期回执。备份恢复核对仍归 T21。 [实施与验收](./T15账号注销与回执恢复.md)

2026-12-15 T15 单个会话删除通过本地联合回归，8 项实施与验收任务完成并归档。已同步随源清理、跨会话历史隔离和原地址回执。 [交付记录](./T15单个会话删除.md#第-4-组-联合回归与交付记录) · [data-deletion 主规格](../../openspec/specs/data-deletion/spec.md) · [归档任务](../../openspec/changes/archive/2026-12-15-add-conversation-deletion/tasks.md)

2026-12-15 T15 首批已归档，单张行动卡的预览、确认、派生清理、历史隔离和原地址回执恢复共 8 项任务通过本地验收。其余删除对象另行推进。 [实施与验收](./T15行动卡删除与回执恢复.md) · [data-deletion 主规格](../../openspec/specs/data-deletion/spec.md) · [归档任务](../../openspec/changes/archive/2026-12-15-add-action-deletion-and-receipts/tasks.md)

2026-12-15 T13：本地长期记忆的确认、按轮选用、纠正、删除和历史隔离已验收并归档，共 11 项任务。普通和知识增强的两条选用轮均只采用部分约束，详见[实施记录](./T13长期记忆私有接口.md)、[真实验收](../acceptance/T13长期记忆真实验收.json)及[归档任务](../../openspec/changes/archive/2026-12-15-add-local-long-term-memory/tasks.md)。

2026-12-14：[T05 / T06 三组模型配置](./T05T06三组模型配置.md)，对应 `configure-model-providers`，覆盖七场景三组环境配置、`remote` 协议迁移和索引身份；真实服务及 Linux 验证另列。

2026-12-11 紧凑侧栏完成：底部一行、48px历史行、短日期与完整标题提示已实现；工程65/109单元及开发 / 构建预览检查通过。当前19/23，摘要接口仍待定，见[第14节](./T12行动保存反馈与继续讨论.md#14-底部一行紧凑侧栏2026-12-11)、[侧栏证据](../acceptance/T12侧栏紧凑化验收.json)。

2026-12-11 T12界面方案A：导航、图标保存 / 编辑、有界弹窗、单列列表和详情双页签已实现，工程62/109单元及开发 / 构建预览检查通过；列表摘要因现有接口清空步骤而待用户选择。新增4.6后18/22，详见[第13节](./T12行动保存反馈与继续讨论.md#13-用户确认方案a后的界面优化2026-12-11摘要接口待选择)、[界面证据](../acceptance/T12界面优化验收.json)。以下18/21为前阶段时点。

2026-12-11 T12当前以main为准：[必要性核对、撤回及新功能验证](./T12行动保存反馈与继续讨论.md#12-用户要求以-main-为准必要性核对撤回及新功能验证2026-12-11)、[独立证据](../acceptance/T12必要性核对与撤回验证.json)。两份提示恢复main、逐轮语义审阅撤回；工程59/109单元及全量隔离231通过/1跳过，功能CLI四轮通过，真实外发0。旧三批及提示扩展/撤回的完整过程保留在阶段记录第6–12节；当前仍18/21，仅补新功能未验项，不重开main内容质量验收。

2026-12-10 天气后续：[成都截图问题修复](./T10T11天气工具与有限循环.md#6-成都截图问题修复2026-12-10)，沿用 `add-weather-agent-loop` 任务 4.1–4.5。真实候选层级匹配、固定范围 / 失败说明及新提示文案已追加，整周 / 历史范围保持未支持，旧验证批次保留。

2026-12-10：[T10 / T11 天气工具与有限循环](./T10T11天气工具与有限循环.md)，对应 [add-weather-agent-loop](../../openspec/changes/add-weather-agent-loop/tasks.md)；新增 `weather-tools` / `agent-loop`。非知识分阶段方案、显式开关、城市消歧、公共预报和有限循环已实现；知识原文卡不变，真实服务、隔离数据库及开发 / 预览两端均留证，不将完整 S4 或专业建议质量记为完成。

2026-12-09：[Google无重排真实验证](./T05当前短卡成对评测.md)已按用户授权运行现有7题正式短卡及8组有限追问；工程均通过，旧短卡标签6/7（E04现为需要上下文，旧金标保持），追问8/8。67次HTTP尝试含1次连接超时经原有限重试恢复，重排 / 生成 / 独立复核均0，随机测试库残留0；节流最小6499ms，严格6500ms间隔检查未通过，见[汇总证据](../acceptance/T05Google无重排真实验证汇总.json)。24题已确认金标与预算，冻结文件及旧证据保持；rerank与成对比较暂缓，6.1 / 6.2仍未完成（20/22）。

2026-12-09 当前T08：[完整短卡原文展示](./T08完整短卡原文展示.md)，对应 [render-extractive-knowledge-answers](../../openspec/changes/archive/2026-12-09-render-extractive-knowledge-answers/tasks.md)。用户已批准并完成19/19，包含严格结果类型、完整卡资格、来源事务、实际计额、固定模板及D08知识路径例外。check前端44 / 后端68、数据库 / HTTP129项、两端开发代理与构建预览20项、真实检索7个固定标签通过；失败和语义边界见正文，不代表完整T08或专业审核完成。

2026-12-09 历史方案：[固定安全提示与独立依据复核](./T08固定安全提示与独立依据复核.md)。实现与工程检查通过，当前13/14；同模型复核仍放行两条资料外泛化建议，语义验收未通过，不提升全局任务状态。

参考资料展示：[T09 资料面板与依据边界](./T09参考资料展示与依据边界.md)。完成回答与回看显示实际绑定片段，自编卡非权威标识及依据约束已加入；两端界面和本地回归通过，真实生成三次503，未记作语义通过。

上游故障恢复：[T06 错误分类与有限重试](./T06上游错误分类与有限重试.md)。用户已选用原供应商下的有界退避、每次计额与阶段诊断，验证记录见正文。

本机接入执行：[T05 自编知识库接入与真实验证](./T05本机自编知识库接入与真实验证.md)。已备份并追加五份自编测试卡，旧九条保持；真实索引5/5、检索用例5/5、一次正式路由真实Google生成及来源绑定通过。后端已恢复响应，页面四次生成遇上游错误，运行进程记录HTTP503；页面成功及稳定性仍待复测，未标记全部完成。

聊天接口优化：[取消窗口聚焦重复请求](./T09历史有效性提示与草稿恢复.md#5-取消窗口聚焦重复请求2026-12-08)。用户确认移除focus / visibilitychange刷新，保留业务刷新及409恢复；Chrome虚构API12项断言和全量检查通过，[独立证据](../acceptance/T09取消聚焦刷新验收.json)。

日常库最新核查：[T05 日常知识库准入核查](./T05日常知识库准入核查.md)。九个当前来源与原清单身份一致，但用途仍限本机研究、缺少检索策略；当前 0 切片 / 0 向量。已列出逐来源缺口、混合年龄切片问题及待确认的 Google 处理范围，尚未索引或调用模型。

最新聊天规则：[真实养育输入与数据出站](./T06真实养育输入与数据出站.md)，对应 [allow-personal-parenting-chat](../../openspec/changes/archive/2026-12-09-allow-personal-parenting-chat/tasks.md)。支持真实表达与非阻断提示；用户最新要求测试阶段同时取消数据条款 / 免费资格确认启动门槛，前批软件与手机 / PC 验证保留；历史阶段的通用 / 虚构限制已由此更新。

历史真实结果：[可选重排与真实语义测评](./T05可选重排与真实语义测评.md)，保留独立开关、旧Google生成链路与24题记录；旧阶段参数已退出当前脚本，当前成对入口见上方说明，硅基真实对比仍待验收。

2026-12-08 当前 RAG 入口：[T05 基础 RAG 实现](./T05基础RAG实现.md)及[本地验收](../acceptance/T05基础RAG本地验收.json)。当前正式流程已替代旧 fixture 路径 / 兼容，旧批次记录保留当时事实；真实服务与语义效果尚待后续验收。

> 核对日期：2026-12-07。范围：5 份正式实施文档、10 份验收 JSON、25 张截图，以及 20 个已归档 OpenSpec change。按用户确认更新四份实施文档，并将原三份模型 / 聊天记录合为一份；保留各 change 和批次，不改原始 JSON / 截图，不重新运行业务验收。本机笔记不纳入正式索引。

## 1. 阅读与归属规则

- 阶段和父任务沿用[实施计划](../实施计划.md#3-阶段总览)及 [MVP 开发任务](../MVP开发任务.md)；阶段负责组织入口，不作为合并依据。
- `openspec/specs/` 保存当前能力契约；归档 change 的 `specs/` 保存当次增量，`tasks.md` 保存子任务及完成记录。下表链接到具体 change 的任务，能力列按该归档中实际存在的增量文件列出。
- 实施记录保存实现细节、验证过程和边界；JSON 和截图保存对应批次的证据。一份实施记录可覆盖多个 change，一个 change 也可有多批实施和证据。
- `skip_specs` 的工程或视觉变更没有增量规格是已记录的处理，不补造规格。未找到独立 change 的局部修正如实列出，不挂靠到名称相似的变更。
- 归档、任务勾选、格式检查、真实模型成功与全局阶段完成分别判断。T07 / T09 前置交互已实现，不等于 S3 的 RAG、引用、长对话摘要和完整复核已交付。

## 2. 阶段、任务、change 与实施记录

### S3：知识资料准入与维护（活动变更）

| 父任务 | OpenSpec change | 增量能力 | 实施与验证入口 |
| --- | --- | --- | --- |
| T04 / F08；T05 前置 | [prepare-knowledge-admission](../../openspec/changes/prepare-knowledge-admission/tasks.md) | knowledge-maintenance；尚未同步主规格 | [T04 知识准入与维护](./T04知识准入与维护.md)、[资料核查表](../../knowledge/sources/准入核查表.md)、[最新实际验收](../acceptance/T04依赖撤下验收.json)；九个本机研究限定来源、20 条；[依赖过滤已实现](./T04依赖撤下与验证.md)，完整产品准入仍待完成，不归档 |

本节新增活动变更不计入文首历史整理批次的 20 个已归档 change；原 JSON 与截图保持，T04 另有首批导入、第二批清单准备 / 导入、四项清单准备 / 导入及依赖撤下六份 JSON。当前正式实施文档新增 T04 维护及依赖撤下两份，文首数量是此前整理范围。

### S3：T05 检索基础（2026-12-09 已归档）

| 父任务 | OpenSpec change | 增量能力 | 实施与验证入口 |
| --- | --- | --- | --- |
| T05 / F04；B02 / B03 / B11、A04 / A07 前置 | [prepare-knowledge-retrieval-foundation](../../openspec/changes/archive/2026-12-09-prepare-knowledge-retrieval-foundation/tasks.md) | [knowledge-retrieval主规格](../../openspec/specs/knowledge-retrieval/spec.md)；15条要求、32个场景已同步 | [当前实现](./T05基础RAG实现.md)、[恢复核对复测](../acceptance/T05恢复核对9.1修复复测.json)、[同步归档核对](../acceptance/T05检索基础规格同步归档.json)；变更22/22，完整T05 / D09 / T21等仍未完成 |

以下段落保留2026-12-07各批次的历史状态；当时“待复核 / 不归档 / 无数据库”等表述不代表当前归档结果，原证据不改写。

本次新增一份实施说明和一份验收 JSON，不计入文首历史整理数量；保留变更待复核，不归档。

2026-12-07 用户随后选择继续同一变更的隔离库批次，追加任务 5.1–5.4：[T05 隔离库向量检索](./T05隔离库向量检索.md)、[本批证据](../acceptance/T05隔离库向量检索验收.json)。已新增显式迁移及虚构资料真实 pgvector 存储 / 搜索 / 引用适配；上表“无数据库”仅指首批纯函数时点。上一批 JSON 保留，本批另记录全量回归中的 T06 首次失败及复测，T04 / T05 全项仍未完成，不归档。

后续用户选择继续用途与精确年龄，追加 6.1–6.4：[T05 用途门控与片段年龄](./T05用途门控与片段年龄.md)、[本批证据](../acceptance/T05用途门控与片段年龄验收.json)。已实现三用途机器门控、完整依赖传播和逐片段年龄，缺失策略默认不进入检索 / 引用；旧清单哈希与维护兼容。前端 30、后端 47 项单元及 77 项数据库回归通过；无新增 SQL / 日常库迁移、真实模型调用或真实资料批准。

用户随后选择继续 7.1–7.4：[T05 向量撤下清理与恢复边界](./T05向量撤下清理与恢复边界.md)、[本批证据](../acceptance/T05向量撤下清理与恢复边界验收.json)。已实现撤下事务物理清理、版本依赖传播、共用维护锁和受限 reconcile；前端 30、后端 47 项单元及 85 项数据库回归通过。先复现 2 条向量残留再修复；无新增 SQL / 日常库迁移或真实模型调用，整库备份恢复与完整 D09 仍未完成。

用户继续 8.1–8.4：[T05 受控生成来源复查与撤回](./T05受控生成来源复查与撤回.md)、[本批证据](../acceptance/T05受控生成来源复查与撤回验收.json)。fixture 内部注入真实 run / SSE，固定依据的生成 / 发布前及等待检查、失效撤回、最终同事务核验已实现；前端 30、后端 47 项单元及 96 项数据库 / HTTP 回归通过。原型空引用 / 保存禁用保持；真实 RAG、已完成历史失效与完整风险复核未交付，无日常库操作或真实模型调用。

### S3：历史来源有效性（后端活动变更）

| 父任务 | OpenSpec change | 增量能力 | 实施与验证入口 |
| --- | --- | --- | --- |
| T05 / T07 / T08；B02 / B07 / B12、A04 前置 | [track-answer-source-validity](../../openspec/changes/track-answer-source-validity/tasks.md) | answer-source-validity；修改 answer-streaming，未同步主规格 | [后端实现](./T05历史来源绑定与失效传播.md)、[独立证据](../acceptance/T05历史来源绑定与失效传播验收.json)；新增持久依据、原子完成、保守重置与统一投影，104 项数据库 / HTTP 回归通过，界面另批确认 |

用户要求的前序提交为 `9af6fc0`；本批在新 `mmy/track-answer-source-validity` 分支保持未提交。旧基础变更 21/21 与五批 JSON 保持，不自动归档或重新声明全局任务完成。

2026-12-08 用户批准同一变更第4组：[T09历史有效性提示与草稿恢复](./T09历史有效性提示与草稿恢复.md)、[独立界面证据](../acceptance/T09历史有效性界面验收.json)。前端32、后端47项单元及格式/类型/构建通过，手机/PC开发和预览使用虚构API检查；未改后端或重跑数据库，原后端6/6与104项历史证据保持。

### S0：实施基线

| 父任务 | OpenSpec change | 增量能力 | 实施与验证入口 |
| --- | --- | --- | --- |
| T00；T01 仓库子项 | [establish-development-baseline](../../openspec/changes/archive/2026-12-03-establish-development-baseline/tasks.md) | 无；工程 / 文档准备例外 | [开发基线](./开发基线.md)，含固定样例、来源候选和当时环境检查 |

### S1：工程、认证、档案与页面基础

T09 在本阶段只表示页面与组件前置子项，不表示问答界面全项验收。

| 父任务 | OpenSpec change | 增量能力 | 实施与验证入口 |
| --- | --- | --- | --- |
| T01 / A07 子项 | [establish-application-workspace](../../openspec/changes/archive/2026-12-03-establish-application-workspace/tasks.md) | application-health | [项目 README](../../README.md)、change 任务及其 [README](../../openspec/changes/archive/2026-12-03-establish-application-workspace/README.md) |
| T01 / T09 前置 | [migrate-frontend-to-tailwind](../../openspec/changes/archive/2026-12-04-migrate-frontend-to-tailwind/tasks.md) | 无；skip_specs | [实施计划的历史交接记录](../实施计划.md#7-当前状态与交接格式)、change 任务中的完成证据 |
| T01 / T09 前置 | [use-default-component-styles](../../openspec/changes/archive/2026-12-04-use-default-component-styles/tasks.md) | 无；skip_specs | 实施计划的历史交接记录、change 任务中的完成证据 |
| T01 / T09 前置 | [use-tailwind-responsive-breakpoints](../../openspec/changes/archive/2026-12-04-use-tailwind-responsive-breakpoints/tasks.md) | 无；skip_specs | 实施计划的历史交接记录、change 任务中的完成证据 |
| T02；T03 / T09 / T19 / T21 基础子项 | [add-email-password-auth](../../openspec/changes/archive/2026-12-04-add-email-password-auth/tasks.md) | account-auth、application-health、database-foundation | [T02 认证与数据库](./T02认证与数据库.md#验证记录) |
| T02 / A07 子项 | [validate-auth-fields](../../openspec/changes/archive/2026-12-04-validate-auth-fields/tasks.md) | account-auth | [字段校验补充](./T02认证与数据库.md#字段校验补充2026-12-04) |
| T02 / T09 前置 | [refresh-auth-visual-design](../../openspec/changes/archive/2026-12-04-refresh-auth-visual-design/tasks.md) | 无；skip_specs | [登录页视觉更新](./T02认证与数据库.md#登录页视觉更新2026-12-04) |
| T03；T07 / T09 前置 | [add-profile-context](../../openspec/changes/archive/2026-12-04-add-profile-context/tasks.md) | profile-context | [T03 档案与会话](./T03档案与会话.md#验证记录) |
| T03 / T09 前置 | [separate-routed-pages](../../openspec/changes/archive/2026-12-04-separate-routed-pages/tasks.md) | page-navigation | [页面与路由优化的初次记录](./页面与路由优化.md#验证记录) |
| T03 / T09 前置 | [refresh-aurora-interface](../../openspec/changes/archive/2026-12-04-refresh-aurora-interface/tasks.md) | page-navigation | [极光主题与顶部导航](./页面与路由优化.md#极光主题与顶部导航2026-12-04) |
| T03 / T09 前置 | [restore-conversation-sidebar](../../openspec/changes/archive/2026-12-04-restore-conversation-sidebar/tasks.md) | page-navigation | [会话侧栏与档案弹窗](./页面与路由优化.md#会话侧栏与档案弹窗2026-12-04)、[档案列表补充验收](./页面与路由优化.md#档案列表独立页面补充验收) |
| T02 / T09 前置 | [account-dropdown-menu](../../openspec/changes/archive/2026-12-04-account-dropdown-menu/tasks.md) | page-navigation | [账号名称与直接退出菜单](./页面与路由优化.md#账号名称与直接退出菜单2026-12-04) |
| T03 / T09 前置 | [simplify-question-profile-actions](../../openspec/changes/archive/2026-12-04-simplify-question-profile-actions/tasks.md) | page-navigation | [提问区档案入口精简](./页面与路由优化.md#提问区档案入口精简2026-12-04) |

### S2：模型接入及 T07 / T09 的聊天前置子项

以下变更涉及相邻任务，沿用原父任务映射，不因集中列于本节而将其计入 S2 或 S3 整项完成。

| 父任务 | OpenSpec change | 增量能力 | 实施与验证入口 |
| --- | --- | --- | --- |
| T06；T07 / T09 / T16 前置 | [add-model-block-stream](../../openspec/changes/archive/2026-12-04-add-model-block-stream/tasks.md) | answer-streaming、profile-context、page-navigation | [T06 早期模型与块流](./模型与聊天实现及验收.md#早期模型与块流2026-12-04)对应任务 1–4 的早期批次；[聊天交互与模型验证](./模型与聊天实现及验收.md#标准聊天与真实两轮2026-12-04)对应任务 4.2、5.1–5.4 的后续批次 |
| T06 / T07 基础 / T09 | [refine-chat-streaming-actions](../../openspec/changes/archive/2026-12-07-refine-chat-streaming-actions/tasks.md) | answer-streaming、profile-context | [文字流与编辑](./模型与聊天实现及验收.md#文字流与编辑2026-12-07) |
| T09 / A07 子项 | [simplify-conversation-toolbar](../../openspec/changes/archive/2026-12-07-simplify-conversation-toolbar/tasks.md) | answer-streaming | [会话页精简补充](./模型与聊天实现及验收.md#会话页精简补充2026-12-07) |
| T03 / T06 / T07；T09 相关子项 | [fix-chat-age-context](../../openspec/changes/archive/2026-12-07-fix-chat-age-context/tasks.md) | answer-streaming、profile-context | [匿名对象及固定年龄上下文](./模型与聊天实现及验收.md#匿名对象及固定年龄上下文2026-12-07) |
| T06 / T07 基础 / T09 | [refine-chat-reasoning-presentation](../../openspec/changes/archive/2026-12-07-refine-chat-reasoning-presentation/tasks.md) | answer-streaming | [思考摘要与消息状态](./模型与聊天实现及验收.md#思考摘要与消息状态2026-12-07) |
| T09 / A07 子项 | [animate-chat-waiting](../../openspec/changes/archive/2026-12-07-animate-chat-waiting/tasks.md) | answer-streaming | [呼吸等待动效](./模型与聊天实现及验收.md#呼吸等待动效2026-12-07)；已归档，任务 2/2，本批为受控组件状态验收 |

### 没有独立命名 change 的记录与跨变更说明

| 记录 | 归属说明 | 处理建议 |
| --- | --- | --- |
| [认证反馈统一](./T02认证与数据库.md#认证反馈统一2026-12-04) | 原记录明确直接修改、未新建 spec | 留在 T02 文档，不追补虚构 change |
| [提问框底色一致性修复](./页面与路由优化.md#提问框底色一致性修复2026-12-04) | 既有效果稿的局部实现修正，未找到独立命名 change | 留在页面记录；所在分支名不是 change 归属依据 |
| [历史问题操作栏](./模型与聊天实现及验收.md#历史问题操作栏2026-12-07) | 原记录保存用户确认及验证，但未标注独立命名 change | 保留为局部调整，不推定属于邻近的摘要或等待动画变更 |

## 3. 验收 JSON 对应表

所有 JSON 均有实施记录引用；未发现应用或测试读取这些文件。没有字节完全相同的 JSON。日期相同或属于同一 change，均不足以认定为同一次执行。

| change / 批次 | 文件 | 独立证明内容与建议 |
| --- | --- | --- |
| add-model-block-stream / 早期原型 | [T06浏览器验收](../acceptance/T06浏览器验收.json) | 固定替身、开发 / 构建入口、块流与停止恢复；保留为历史批次 |
| add-model-block-stream / 早期真实失败 | [T06真实联调](../acceptance/T06真实联调.json) | 3.5 型号单次失败、事件时序和已知消耗；保留，不用后续成功覆盖 |
| add-model-block-stream / 后续聊天 | [聊天浏览器验收](../acceptance/聊天浏览器验收.json) | 真实两轮对应的历史恢复、隐私拦截及响应式观察；保留 |
| add-model-block-stream / 后续聊天替身 | [聊天替身交互验收](../acceptance/聊天替身交互验收.json) | 构建入口、停止刷新、回看不强制滚底；与真实调用分开保留 |
| add-model-block-stream / 后续真实两轮 | [聊天真实联调](../acceptance/聊天真实联调.json) | 3.1 型号两次成功、run 标识及用量；与早期失败分开保留 |
| refine-chat-streaming-actions / 替身浏览器 | [聊天组件浏览器验收](../acceptance/聊天组件浏览器验收.json) | 文字增量、编辑、复制反馈、背景锁定、滚动及预览；保留历史范围 |
| refine-chat-streaming-actions / 真实浏览器 | [聊天组件真实浏览器验收](../acceptance/聊天组件真实浏览器验收.json) | 未完成时已出现首字、编辑失败后显式重试成功；不是前一份替身数据的副本 |
| refine-chat-streaming-actions / 真实 API | [聊天组件真实联调](../acceptance/聊天组件真实联调.json) | 4 次调用、3 成功 / 1 失败、未知用量及旧版本；与浏览器观察分开保留 |
| fix-chat-age-context / 真实 API | [年龄上下文真实联调](../acceptance/年龄上下文真实联调.json) | 匿名年龄出站、两轮识别及昵称 / 依据日期未自动拼入；保留 |
| refine-chat-reasoning-presentation / 真实 API 与替身汇总 | [思考摘要真实联调](../acceptance/思考摘要真实联调.json) | 两次真实摘要长度为 0，含替身及清理计数；保留真实 / 替身字段边界 |

会话页精简、历史问题操作栏和呼吸等待动效没有另存独立 JSON，实际结果已记录在相应章节。缺少独立 JSON 不等于未验收，也不新增空文件补齐数量。

## 4. 截图对应表

25 张截图均有原实施记录引用，没有字节完全相同的副本。以下全部是相应批次的证据，后续实现替代旧界面，不改变图片当时的归属。部分归档任务明确要求保留截图，不能因当前页面不同直接清除。

| change / 批次 | 截图 | 评估 |
| --- | --- | --- |
| refresh-aurora-interface | [aurora-desktop](../screenshots/aurora-desktop.png)、[aurora-mobile](../screenshots/aurora-mobile.png) | 旧顶部导航；任务 3.1 明确保留两端截图。保留为该次视觉验收，勿作当前效果图 |
| restore-conversation-sidebar / 侧栏及弹窗 | [conversation-sidebar-desktop](../screenshots/conversation-sidebar-desktop.png)、[conversation-sidebar-mobile](../screenshots/conversation-sidebar-mobile.png)、[conversation-sidebar-drawer](../screenshots/conversation-sidebar-drawer.png)、[child-create-dialog](../screenshots/child-create-dialog.png)、[child-edit-dialog](../screenshots/child-edit-dialog.png) | 同一 change 的不同视口、抽屉及弹窗状态；后续首页图片不覆盖全部状态，保留 |
| restore-conversation-sidebar / 档案列表补充 | [children-page-desktop](../screenshots/children-page-desktop.png)、[children-page-mobile](../screenshots/children-page-mobile.png)、[children-quick-dialog](../screenshots/children-quick-dialog.png) | 同一 change 的补充验收，含独立列表和快捷弹窗；保留 |
| account-dropdown-menu | [account-menu-desktop](../screenshots/account-menu-desktop.png)、[account-menu-mobile](../screenshots/account-menu-mobile.png) | 两端菜单位置不同；任务 1.2 要求保留截图证据，保留 |
| simplify-question-profile-actions | [question-profile-desktop](../screenshots/question-profile-desktop.png)、[question-profile-mobile](../screenshots/question-profile-mobile.png)、[question-profile-menu-desktop](../screenshots/question-profile-menu-desktop.png)、[question-profile-menu-mobile](../screenshots/question-profile-menu-mobile.png) | 普通状态与菜单边界、两端布局分别有价值，保留 |
| add-model-block-stream / 早期原型及失败 | [t06-desktop](../screenshots/t06-desktop.jpg)、[t06-mobile](../screenshots/t06-mobile.jpg)、[t06-mobile-streaming](../screenshots/t06-mobile-streaming.jpg)、[t06-real-failure](../screenshots/t06-real-failure.jpg) | 分别证明原型布局、生成中及真实失败撤回；可随同 change 的文档合并统一引用，当前保留图片 |
| add-model-block-stream / 后续聊天 | [chat-desktop](../screenshots/chat-desktop.jpg)、[chat-mobile](../screenshots/chat-mobile.jpg) | 标准聊天替代演示的独立批次；任务 5.4 包含截图交付，保留历史证据 |
| refine-chat-streaming-actions | [chat-elements-desktop](../screenshots/chat-elements-desktop.jpg)、[chat-elements-mobile](../screenshots/chat-elements-mobile.jpg)、[chat-elements-real-streaming](../screenshots/chat-elements-real-streaming.jpg) | 文字流、编辑操作及真实增量的历史证据；未覆盖之后的摘要、精简与呼吸等待，保留且不标成最终界面 |

摘要和呼吸等待记录未另存最终截图文件。已有文字及数值证据保留，不借用旧图证明新效果，也不为本次文档评估调用模型或补做业务截图。

## 5. 本次更新与合并

### 四份实施文档按当前代码更新

| 文档 | 更新结果 |
| --- | --- |
| [开发基线](./开发基线.md) | 当前工具清单、工程 / 数据库 / 聊天基础及剩余任务置于前面；初始 S0 环境与验收独立标为历史 |
| [T02认证与数据库](./T02认证与数据库.md) | 当前认证、兼容昵称接口、已交付的档案 / run 边界与 change 对应；保留原启动命令及逐批验证 |
| [T03档案与会话](./T03档案与会话.md) | 固定会话快照、PATCH 拒绝更新、匿名月龄和当前接口；早期可纠正年龄的验证保留为旧行为 |
| [页面与路由优化](./页面与路由优化.md) | 当前侧栏 / 抽屉、独立列表、创建 / 编辑弹窗、对象菜单与直接聊天路由；逐批截图继续归属原 change |

### 三份模型 / 聊天记录合并

原 T06 模型与块流、聊天交互与模型验证、聊天组件与文字流验收，统一为[模型与聊天实现及验收](./模型与聊天实现及验收.md)。这是本轮用户确认的文档合并范围；文内仍分开维护六个命名 change 及未单建 change 的局部调整，不合并或改写 OpenSpec 规格。

- 文首集中说明当前实现、模型配置、接口、八类事件与迁移，并直接关联配置、provider、上下文、runner 和前端等待组件的源码。
- add-model-block-stream 的早期失败、后续两轮成功分别成节；文字流、背景锁定、页面精简、年龄、思考摘要、历史问题操作栏与呼吸等待保留各自批次。
- 3.5 型号旧失败没有因 3.1 成功而被写成已修复，编辑失败及未知用量、真实摘要长度为 0、受控组件动效验收等独立事实继续保留。
- 原三份文件被合并文件替代，相关入口与路径 / 章节引用同步更新；10 份 JSON、25 张截图及原 change 目录保持不变。

## 6. 维护边界

- `_docs/` 保留为 Git 忽略的本机笔记，不作为正式文档依赖或验收依据；不移动笔记、不修改忽略规则，也不自动将本机资料纳入版本管理。
- 实施计划的当前状态与下一批入口已依据现有交付记录校正；S2 本地原型和真实聊天通过，S3 只完成部分前置能力，完整知识问答、T07 / T08 / T09 及 Linux 边界继续保留。历史批次与原任务勾选不因本次说明修订而改变。
- 不因旧截图与当前界面不同而清除其历史证据；不把思考摘要当作长对话压缩摘要，不把前置交互或本地原型当作完整 T07 / T08 / T09 或 Linux 交付。
- 后续记录继续关联 change、父任务、批次、模式、实际结果及证据；无独立 change 的局部修正如实标明，不补造规格。


- [T07 有限追问检索](./T07有限追问检索.md)：十句式、六条检查 / 一条外发、屏障、固定澄清与独立新语料；工程和真实语义结果分开留证。
