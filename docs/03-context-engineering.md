# Context Engineering（上下文编排、压缩折叠与 Tool Exposure）

> **定位**：负责每个 Model Round 前的上下文编译（System Prompt、MCP instructions、Skills、User Memory、历史消息）、同轮 Tool Result 预算裁剪、128k 步进折叠、160k 增量压缩，以及 MCP 按需暴露（`deferred_search` + 原生/Host `tool_search`）。

## 1. 架构与核心链路

```text
compileRound() [每次 model.streamRound() 前]
  ├─ 1. 注入 System Prompt + MCP instructions + <skill_catalog>/<skills_context> + <user_memory> + 已有 Summary
  ├─ 2. 按需历史折叠 (estimated >= 128k 且满足收益门槛，保留最近 3 个 Tool Unit)
  │     ├─ 豁免折叠：read_file / search_file / read_file_lines / tool_search / 产物写入
  │     └─ 写入参数折叠：WRITE_ARGUMENT_TOOL_NAMES (create_file / create_report)
  ├─ 3. DeepSeek V3 tokenizer 统一估算 (Window - maxOutput - safetyMargin)
  └─ 4. >= 160k 触发增量摘要压缩 (6 段 XML, O(N) batching) / 85% 后台异步预压缩

Tool Exposure & 调度：
  Run Latch MCP Catalog → ToolExposureService (默认 deferred_search, directCap=0)
    ├─ deepseek-flash (Responses API, supportsNativeToolSearch=true) → 原生 tool_search_call / output (不改顶层 tools[])
    └─ 非原生模型回退 → Host function tool_search → activatedTools (上限 12，下轮升格进 tools[])
  同批只读工具 → ToolBatchScheduler (4 并发 + 同 Run 幂等去重)
```

- **核心模块**：`apps/api/src/context-engineering/{context-engineering.service,context-engineering.types}.ts`、`apps/api/src/tools/tool-exposure/*`、`apps/api/src/agent-runtime/tool-batch-scheduler.ts`、`packages/deepseek-v3-tokenizer/src/index.ts`。

## 2. 关键契约与硬参数

### 2.1 编译、折叠与压缩

| 常量 / 字段 | 现网值 | 说明 |
| --- | --- | --- |
| `DEEPSEEK_COMPACTION_TRIGGER_TOKENS` | **`160_000`** | 触发增量前缀压缩（`model-catalog.ts`） |
| `PRE_COMPACTION_TRIGGER_RATIO` | **`0.85`** | 达到 85%（136k）后台异步预压缩，降低下轮首字阻塞 |
| `TOOL_RESULT_COLLAPSE_TRIGGER_TOKENS` | **`128_000`** | 达到 128k 且收益 `>= 8_000` token 或 `>= 3` batches 才折叠，保护 KV-Cache |
| `RECENT_TOOL_UNITS_TO_KEEP` | **`3`** | 历史折叠保留最近 3 个封闭 Tool Unit 完整 inline |
| `toolResultMaxTokens` / `RoundBudget` | `8_000` / `16_000` | 单条与同轮 Tool Result 预算上限（超限外置 COS，file-tool 报错不静默外置） |
| `COMPACTION_PROMPT` 格式 | 6 个 XML 标签 | `<goal>`、`<constraints>`、`<completed>`、`<artifacts>`、`<failed_attempts>`、`<open_issues_and_next_steps>` |
| `CompactionState` | `summary`, `coveredThroughMessageId`, `coveredThroughItemId`, `coveredMessageCount`, `coveredUnitCount`, `version`, `tokenCount` | 仅 Run 成功终态提交至 `context_compaction_states`；异常终态不推进 |

### 2.2 Tool Exposure 与 `tool_search`

| 配置 / 常量 | 现网值 | 说明 |
| --- | --- | --- |
| `exposureMode` | **`'deferred_search'`** | `ToolExposureConfigService` 默认策略（`enabledTools` 白名单仍强制 Direct） |
| `DEFAULT_MCP_DIRECT_CAP` / `LIMIT` | **`0`** / **`4`** | MCP 默认全进 deferred；单次 `tool_search` 默认返回 4 条 |
| `MCP_ACTIVATED_CAP` / `MAX_SCHEMA` | **`12`** / **`12_288`** | 单 Run 最多留存 12 个激活工具；单条 schema 超 12KB 不 activate |
| `TOOL_BATCH_MAX_CONCURRENCY` | **`4`** | 只读工具受控并发度；`tool_search` 同轮优先执行（same-turn activation） |
| Query 语言与计数 | 中英文 / 不计 turn | `tool_search` 不计 tool turn、结果**免折叠**、Delivery 阶段不注入 |

## 3. 关键工程取舍与边界坑点

1. **保 KV-Cache 前缀命中**：按 Transcript Unit 切分防 orphan tool 报 400；原生 `tool_search` 激活的工具随 `tool_search_output` 下发而**不改顶层 `tools[]`**；暴露列表按 `publicName` 字典序稳定输出；仅真实调用过的工具才留存。
2. **Tokenizer 资产**：`@harness/deepseek-v3-tokenizer` 内置在 Monorepo，禁止运行时读本地 Downloads 或外网下载。

## 4. 演进链路（来时路，简述）

| 阶段 | 之前做法 → 遇到问题 | 现网改法 → 效果 |
| --- | --- | --- |
| **折叠与压缩** | 40k/100k 触发、每轮无条件折叠（连 `read_file` 也转指针）→ 破坏 KV-Cache 且逼出死循环重读 | 128k 步进折叠（豁免 `read_file`/`search_file`/`tool_search`）+ 160k `O(N)` 压缩 + 85% 预压缩 → 消除卡顿与重读 |
| **Tool Exposure** | 全量暴露 / `directCap=32` 静态切分（首轮 21k token, Cache 命中 24%）+ 预计算向量冷启动 22.4s | 全量 `deferred_search` + 本地双语 BM25（`<5ms`）+ Responses 原生 `tool_search` + 4 并发 → 首轮 token 降 71%，Cache 升至 92% |

## 5. 测试入口

- `apps/api/test/unit/context-engineering/context-engineering.service.spec.ts`、`apps/api/test/unit/tools/tool-exposure/`、`apps/api/test/unit/agent-runtime/tool-batch-scheduler.spec.ts`。
