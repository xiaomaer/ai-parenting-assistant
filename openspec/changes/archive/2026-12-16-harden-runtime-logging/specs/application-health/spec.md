## ADDED Requirements

### Requirement: HTTP 访问日志省略查询参数

后端 SHALL 在 HTTP 访问日志的请求 URL 字段中记录不带查询字符串的请求路径，并保持对 Cookie、Authorization 和 Set-Cookie 的脱敏（T16、A04）。

#### Scenario: 带查询参数的 HTTP 请求
- **WHEN** 客户端请求正常接口或未知 API，且 URL 带有查询参数
- **THEN** 访问日志保留请求方法及路径，省略查询字符串。请求仍按原路由和查询参数处理。
