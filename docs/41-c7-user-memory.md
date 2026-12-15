# C7 User Memory（跨会话长期记忆）

> **定位**：为同一用户提供跨 Session 的偏好与稳定事实记忆（`memory_write` 写入 + 向量检索注入 `<user_memory>`）；**不**提供主 Agent 读记忆 Tool，**不**做 Run 结束后第二条 LLM Extractor。C7-C Delegation 与 Candidate 审核未实现。

## 1. 架构与核心链路

```text
写路径：Model calls memory_write(create|update|delete)
  └─> 门控 (拒绝密钥/调研结论/low confidence) → dedup/supersede → 落库 memory_records + embed-on-write

读路径 (每轮 compileRound 前)：
  AgentRuntimeService → MemoryRetrieverService.retrieve()
    ├─ 1. 检查 settings.allowAgentWrite (单开关统一控制读写！关闭即 return null)
    ├─ 2. countActive(userId) === 0 → 0ms 空库短路，跳过远程 embedding
    └─ 3. MemoryEmbeddingService (超时 + 熔断器) → pgvector Top-K (无扩展时 JSONB fallback) → Gate → K5 渲染 <user_memory>
```

- **核心模块**：`apps/api/src/memory/{memory.controller,memory.retriever.service,memory.embedding.service,memory.repository,memory.vector.repository,memory.retrieval.gate,memory.config,memory.constants}.ts`、`apps/api/src/tools/memory-write.tool.ts`。

## 2. 关键契约与硬参数

### 2.1 环境变量与默认阈值

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `MEMORY_READ` / `MEMORY_WRITE` | — | 全局开关 |
| `MEMORY_MIN_SIMILARITY` / `RETRIEVE_TOP_K` | `0.32` / `32` | 向量召回相似度门槛与 Top-K |
| `MEMORY_DEDUP_THRESHOLD` / `ACTIVE_CAP` | `0.92` / `50` | 写入去重 cosine 阈值 / 每用户 active 上限 |
| `MEMORY_SMALL_SET_INJECT` | `false`（生产） | 小集合 bypass 阈值开关 |
| `MEMORY_EMBEDDING_MODEL` / `DIMENSIONS` / `TIMEOUT_MS` | `kinfra-text-embedding-4b` / `2560` / `30000` | 与 Chat 模型分离；换模型需跑 backfill 重算向量 |

### 2.2 接口与统一开关

- `GET/POST/PATCH/DELETE /api/agent/memories` — Settings 记忆列表（「共 N 条」）、手动增删改与 `indexingStatus`。
- `GET/PATCH /api/agent/memory-settings` — 用户级单开关 `allowAgentWrite`（**同时控制读注入与写工具暴露**）。
- `POST /api/agent/memory-candidates/:id/review` — **当前未实现**。

## 3. 关键工程取舍与边界坑点

1. **为什么写用 Tool、读不用 Tool**：写需模型显式决策并由服务端做密钥/去重门控；读若开放 Tool，模型可能绕过相似度 Gate 与 Token 预算。由 Retriever 在编译期统一注入，并附带「优先级低于当前用户指令」的 disclaimer。
2. **本地开发降级**：`NODE_ENV=development` 且无 `MEMORY_EMBEDDING_API_KEY` 时允许 deterministic 伪向量跑通链路；生产禁止。

## 4. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **C7 MVP**<br>2026-10 | 记忆读写开关分离（「可关写仍读」）；无空库短路 | 用户关闭记忆开关后模型仍注入旧记忆，心智冲突；无记忆用户白等 embedding | `allowAgentWrite` **统一控制读和写**（`4e18f65`）+ 空库 0ms 短路 + 查询超时与熔断器（`29d28d1`） | 产品心智一致，彻底消除冷启动与网关抖动阻塞 |

## 5. 配置与测试入口

- **Backfill 脚本**：`pnpm --filter @harness/api memory:backfill-embeddings`。
- **单测**：`apps/api/test/unit/memory/*.spec.ts`。
