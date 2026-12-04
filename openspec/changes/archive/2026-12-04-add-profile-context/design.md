# Design

## Context

复用 T02 的 profiles、Better Auth 会话及私有路由。用户选择生日或手动年龄；UF01 / UF08 的临时对象、固定绑定沿用现有流程。当前不存在消息、模型 run 或摘要。

## Goals / Non-Goals

目标：T03 的本地对象生命周期、共享契约、首个问题与最小页面。非目标：AI 回答、消息追加、摘要 / run 取消、D09 删除、Linux；T03 的完整 AI 提问验收需与 T06 / T09 联测，不因问题可记录提前勾选。

## Decisions

- 在 profiles 添加可空 age JSON、version、operationId / requestHash；保留原昵称记录。`/children` 使用新契约，旧 `/profiles` 保留测试兼容，只有年龄未知的旧资料可经旧接口更新昵称，且递增版本。已补全档案返回 409 引导新接口，防止绕过并发检查。
- age 为 `{ kind: birthDate, birthDate }` 或 `{ kind: manual, months, observedOn }`。不同时收集两种依据，不自动推算手动年龄。新会话携带当前档案版本及本次确认年龄；手动依据必须确认到当天。共享纯函数执行日期 / 范围检查，后端再次校验。
- conversations 保存 owner、不可改 childId（空表示临时对象）、本次 age、首个 question、version、操作 ID / hash。只保存首个问题，T06 / T07 再建设消息历史。详情返回最新孩子档案供比较；会话内年龄纠正通过 PATCH，不提供改绑字段。
- 创建幂等使用 `(owner_id, operation_id)` 唯一约束与请求摘要；`INSERT ... ON CONFLICT DO NOTHING` 后读取并核对摘要。孩子会话创建在事务内锁档案，归属及版本检查与写入原子完成；重复请求先查已有对象，避免后续档案变化影响已成功操作的重试。
- 修改采用 owner + id + expectedVersion 条件；孩子修改与会话年龄修改分别提升版本。后续 T06 使用这两个版本检查旧 run；本批尚无 run，不伪造取消验收。
- `/api/children`：GET 有界 offset / limit 分页，POST 幂等创建；`/:id` GET / PATCH 全量编辑。`/api/conversations` 同样分页 / 幂等创建，`/:id` GET / PATCH 仅改本次年龄。
- 前端以同源请求层、feature hook 与展示组件分离。认证状态提升到 App，私有工作区按账号 key 挂载，卸载使迟到响应失效；401 请求触发账号重新核验并隐藏工作区。不写 localStorage。表单重试复用操作 ID，用户修改内容后使用新 ID。
- 复用已有 Input / Button / Field / Card / Alert，按需添加官方 Select，保持默认样式；页面布局移动优先，PC 两列，保留登录页。

## Risks / Trade-offs

- 手动年龄容易过期 → 每次跨日使用重新填写或确认，不设猜测更新周期。
- 旧会话的手动年龄与档案可能不同 → 分别显示记录日期、本次背景、最新档案；后续生成需显式选择有效背景。
- 首个问题已保存但暂时不能获得回答 → 页面明确标注当前能力；不提前宣布 T03 整项、T07 或 T09 完成。
- 0–6 岁范围 → 接受 0–83 月，生日自然增长超出范围显示需调整，不将其变成年轻年龄。

## Migration Plan

生成并审阅显式 SQL；在独立测试库验证旧资料保留、重复执行、约束、双账号归属、幂等和并发，然后迁移本地应用库。升级为加列 / 新表，不删除旧数据。回退应用前停写新功能，不自动删除业务数据或回退 SQL。无备份恢复或 Linux 验收声明。

## Verification

单元验证生日、月末 / 闰日、未来 / 无效日期、过期与范围；真实 PostgreSQL 覆盖 B03 / B04 / B05 / B08 / B12 对象子项、迁移、幂等、CAS、旧接口防绕过。浏览器覆盖建档 / 编辑、临时 / 未知年龄、切换 / 历史、会话内纠正、失效和手机 / PC；开发及构建入口分别记录。运行类型、单元、构建、OpenSpec 与 diff 检查，无真实外部 API。
