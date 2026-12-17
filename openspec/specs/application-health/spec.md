# application-health Specification

## Purpose

为本地开发和部署提供独立的存活与就绪检查。存活接口仅确认进程可响应，就绪接口检查服务能否接收请求。两者均不调用外部模型，页面无需显示开发连接提示。

## Requirements

### Requirement: 公开进程健康响应

系统 SHALL 在 `GET /api/health/live` 返回 HTTP 200 和 JSON `{"status":"ok"}`，仅表示进程可响应，不访问数据库、模型或天气，也不返回密钥和私有数据。

#### Scenario: 无外部凭据启动
- **WHEN** 本地未配置数据库或模型凭据而后端已启动
- **THEN** 健康接口返回约定的 JSON，且不发起任何外部服务调用。

#### Scenario: 完整应用启动前提
- **WHEN** 启动包含认证能力的完整应用
- **THEN** 必须先满足认证与数据库配置并通过连接检查；已启动后的健康接口仍不查询数据库、不发起模型或天气调用。仅组装公开健康能力的测试应用不要求外部凭据。

### Requirement: 未知 API 使用 JSON 错误

后端 SHALL 对未知 `/api` 路径返回 HTTP 404 和稳定 JSON 错误，不返回前端 HTML 或暴露堆栈。

#### Scenario: 请求不存在的接口
- **WHEN** 客户端向未知 `/api` 路径发送 GET 或 POST
- **THEN** 返回 JSON `NOT_FOUND` 错误和 HTTP 404，可与前端页面路由明确区分。

### Requirement: HTTP 访问日志省略查询参数

后端 SHALL 在 HTTP 访问日志的请求 URL 字段中记录不带查询字符串的请求路径，并保持对 Cookie、Authorization 和 Set-Cookie 的脱敏（T16、A04）。

#### Scenario: 带查询参数的 HTTP 请求
- **WHEN** 客户端请求正常接口或未知 API，且 URL 带有查询参数
- **THEN** 访问日志保留请求方法及路径，省略查询字符串。请求仍按原路由和查询参数处理。
