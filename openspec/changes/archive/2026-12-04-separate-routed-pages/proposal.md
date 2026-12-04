# Proposal

## Why

T03 工作区把建档、提问、历史和详情放在同页，缺少浏览器路由，用户难以区分当前任务。按用户反馈重整 T03 / T09 的展示与导航，保留已验收的后端与数据边界。

## What Changes

- 使用 React Router 拆分认证、新问题、历史列表、会话详情、档案列表 / 创建 / 编辑和账号页面。
- 按用户确认采用桌面侧栏、手机顶部导航，白底、分隔线与常规列表，减少卡片和重复说明；保留品牌蓝及 shadcn 默认控件。
- 建档完成返回档案列表，提问后进入会话详情，历史通过独立链接打开；查询、编辑和错误状态按页面隔离。
- 支持深链接、刷新、前进 / 后退、未登录跳转与安全返回、未知页和对象不存在状态。
- 不改认证规则、数据库、HTTP 业务接口、年龄、幂等和版本语义，不增加 AI 能力或部署范围。

## Capabilities

### New Capabilities

- `page-navigation`: 独立路由、认证守卫、页面任务边界和响应式导航。

### Modified Capabilities

无。已有 account-auth、profile-context 的业务契约保持。

## Impact

影响 frontend 路由、认证上下文、feature 组件 / hook、React Router 依赖及中文交接文档。复用上一批尚未提交的成果，当前分支 `mmy/routed-pages`；不提交、不推送。关联 UF01 / UF08、T03 / T09、A07 的导航与交互子项，无数据库迁移。
