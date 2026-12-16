# Proposal

## Why

T16 本地验收发现，Fastify 访问日志保留 HTTP 查询参数。知识向量请求重试后，成功响应的响应体读取失败会把第二次尝试误记为第一次。数据库如实预留两次额度。

## What Changes

- HTTP 访问日志保留请求路径，移除查询字符串，继续保护认证相关头。
- 知识服务的响应体读取失败日志使用产生该响应的 HTTP 尝试编号，并按现有规则结束请求。

## Capabilities

### New Capabilities

### Modified Capabilities

- `application-health` 增加服务端 HTTP 访问日志脱敏要求。
- `upstream-reliability` 明确知识服务成功响应的响应体读取失败时如何记录尝试编号。

## Impact

变更限于后端日志及回归覆盖，关联 T16、A04、A07、B12。业务请求、响应、退避和计额沿用现有契约。验证使用隔离库和受控传输。 [T16 验收记录](../../../../docs/implementation/T16运行观测验收.md)
