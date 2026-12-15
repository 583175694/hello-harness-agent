# Agent 运行数据分层与迁移收口

> **定位**：解决长会话 `Message.metadata` 膨胀（实测单会话 174 消息达 71MB、单条 1.38MB）导致的加载瓶颈，确立 `Message` / `AgentRun` / `AgentRunDetail` / COS 四层存储模型。**当前状态**：Stage 1–3 已落地，**Stage 4 兼容回填待彻底移除**。

## 1. 四层数据架构

```text
Message (PostgreSQL)            = 轻量聊天正文 + 恢复索引 (deliveryStatus, runId, detailRef, toolCallCount)
AgentRun (PostgreSQL)           = 运行生命周期、计数、错误与耗时
AgentRunDetail (PostgreSQL)     = Workbench 唯一来源 (schemaVersion=1, researchProjection JSON: executions/sources/blocks/plan/context)
AgentRunToolOutput + COS        = 原始大工具输出索引 (storageKey, byteSize, sha256, preview)
```

- **核心模块**：`apps/api/src/runs/run.repository.ts`、`apps/api/src/run-storage/`、`apps/api/src/projection/run-projection.archiver.ts`、`apps/api/prisma/schema.prisma`。

## 2. 关键契约与硬参数

### 2.1 工具输出分层阈值

| 输出大小 | PostgreSQL (`AgentRunDetail` / `AgentRunToolOutput`) | 腾讯云 COS (`runs/{runId}/tools/{toolCallId}/...`) |
| --- | --- | --- |
| `< 8 KB` | 保存完整 `preview` | 可不上传 |
| `8 KB ~ 256 KB` | 保存前 2–8 KB `preview` + 对象引用 | 上传完整内容 |
| `> 256 KB` | 仅保存 `preview`、引用、`byteSize`、`sha256` | **强制上传完整内容** |

### 2.2 API 读取路径

- **会话详情**（`GET /api/agent/sessions/:sessionId`）：仅返回轻量消息与摘要，**不返回**完整 `executions` / `sources` / 原始工具输出。
- **Workbench 详情**（`GET /api/agent/runs/:runId/detail`）：按需加载 `AgentRunDetail`。
- **原始结果读取**：`GET /api/agent/runs/:runId/tools/:toolCallId/output-url`（返回 COS 短期签名 URL，API 不中转大字节）与 `GET .../content`。

## 3. 关键工程取舍与待收口遗留（Stage 4）

- **Stage 4 未清理代码**：`apps/api/src/runs/run.repository.ts` 中的 `mergeRunDetailProjection` 仍保留「`AgentRunDetail` 缺失或 `executions` 为空时从 `Message.metadata` 回填」的兼容 fallback，并继续引用 `apps/api/src/run-storage/metadata-migration.utils.ts`。待确认线上历史数据全量迁移完毕后应彻底移除该 fallback。

## 4. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题（证据） | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **Stage 1–3**<br>2026-10 | `blocks/executions/sources/plan` 全量重复写回 `Message.metadata` | 174 条消息 metadata 71MB，JSON 序列化与首屏传输极慢 | 拆出 `AgentRunDetail` + `AgentRunToolOutput` + COS，`/detail` 按需加载 | 首屏响应瘦身，大输出直读 COS 签名 URL |

## 5. 校验与脚本

- **一次性脚本**：`apps/api/scripts/repair-agent-detail-blocks.ts`、`migrate-agent-metadata.ts`。
- **单测**：`apps/api/test/unit/runs/run.repository.spec.ts`。
