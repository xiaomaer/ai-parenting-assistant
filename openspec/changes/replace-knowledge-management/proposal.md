# Proposal

## Why

当前管理依赖清单和手动索引，检索强制整卡，发现直接读取资料。按[产品设计](../../../docs/知识库管理产品设计.md)第 1–5 节，维护者需要导入一次、按需整理并独立选择两种用途。

## What Changes

- **BREAKING** 用资料库、精选知识和检索测试替换旧后台，取消整卡门槛与原文直接展示。
- 新建空表，不搬迁旧数据，不做双写、整书制卡或自动审核。

## Capabilities

### New Capabilities

- `knowledge-admin` 管理授权资料和精选版本，替代 add-knowledge-admin。

### Modified Capabilities

- `knowledge-retrieval` 统一按月龄检索两类证据。
- `knowledge-excerpts` 取消整卡限制。
- `category-discovery` 仅阅读明确发布的精选。

## Impact

T04、T05、T08、T09、T14 涉及共享契约、Fastify、React、Drizzle 迁移、私有文件与模型调用。保持账号、来源检查、D08、D09 及额度限制。

## T04/T05/T21 旧库退役

在 0021 的资料库与精选切换后，显式移除已清空的旧知识表、旧命令行写入与队列。保留纯本地清单校验、历史迁移、独立撤下记录和新版检索。此次不迁移旧正文，不变更家庭数据和模型配置。
