## REMOVED Requirements

### Requirement: 开发入口显示真实连接状态
**Reason**: 登录与工作区已隐藏开发连接提示，不再展示检测或重试入口。
**Migration**: T01 保留公开存活接口，部署就绪由独立就绪探针核查。

### Requirement: 拒绝不符合契约的健康响应
**Reason**: 前端连接提示已移除，不再有对应的浏览器请求。
**Migration**: 保留服务端最小响应和共享校验，覆盖非法响应回归。
