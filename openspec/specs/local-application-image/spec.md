# local-application-image Specification

## Purpose

在本机隔离的 Docker Compose 项目中，用固定的同源应用镜像执行迁移、验证启动与重建，并演练兼容镜像回退及数据保留。

## Requirements

### Requirement: 本地镜像运行同源应用

系统 SHALL 提供包含编译前端、后端、运行依赖及版本化 SQL 的应用镜像。镜像 SHALL 使用非 root 应用用户，敏感配置 MUST 由运行环境提供。应用与数据库 SHALL 经本地 Compose 网络连接，仅应用入口绑定宿主机回环端口。

#### Scenario: 迁移后启动并使用应用
- **WHEN** 对独立空库运行显式迁移，再从固定镜像启动应用（T19 / P02）
- **THEN** 同源入口支持页面刷新、Cookie 认证与 SSE。未知 API 或静态资源返回 404。就绪检查反映数据库可访问性和停止状态。正常重启不执行迁移。

### Requirement: 保留数据并回退兼容版本

Compose SHALL 在应用容器重建时保留数据库及已配置的独立恢复记录。回退 MUST 使用已经验证与当前迁移及恢复记录兼容的固定版本。

#### Scenario: 重建、升级与回退
- **WHEN** 容器重建并切换到兼容的新构建后回退原镜像（T19 / T21 / P02 / P05）
- **THEN** 已有账号、会话与恢复记录仍可读取，应用版本和迁移状态可确认，登录、历史与替身流式回答仍可使用。
