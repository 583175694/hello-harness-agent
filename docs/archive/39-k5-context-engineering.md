# K5 Context Engineering（多来源注入与 Tool Exposure）

> **定位**：负责统一 `compileRound` 的多来源注入（MCP instructions、Skills、User Memory）以及 MCP 工具的按需延迟暴露（`deferred_search`）与 `tool_search` 协议（K5-A/B 已落地，K5-C 持续演进）。

## 1. 架构与核心链路

```text
Run 创建 Latch MCP Catalog (generation 冻结)
  └─> ToolExposureService (默认 exposureMode: 'deferred_search', directCap: 0)
        ├─ Direct: 内置工具 + Per-server enabledTools 白名单
        └─ Deferred: 其余全部 MCP 工具 (建内存 BM25 索引 DeferredToolSearchIndex)
              ├─ 支持原生协议 (deepseek-flash, api='responses', supportsNativeToolSearch=true)
              │    └─> 原生 tool_search_call / tool_search_output (激活工具随 output 下发，不改顶层 tools[])
              └─ 非原生模型回退
                   └─> Host function tool_search → 写入 activatedTools (上限 12，下轮升格进 tools[])
```

- **核心模块**：`apps/api/src/tools/tool-exposure/{tool-exposure.service,tool-exposure.config,tool-exposure.constants,tool-search.tool,deferred-tool-search-index,activated-tool-pool}.ts`、`apps/api/src/agent-runtime/tool-batch-scheduler.ts`、`apps/api/src/model/openai-compatible-model.adapter.ts`。

## 2. 关键契约与硬参数

| 配置 / 常量 | 现网值 | 说明 |
| --- | --- | --- |
| `exposureMode` | **`'deferred_search'`** | `ToolExposureConfigService` 默认策略 |
| `DEFAULT_MCP_DIRECT_CAP` | **`0`** | 除 `enabledTools` 外，MCP 默认全进 deferred |
| `DEFAULT_TOOL_SEARCH_LIMIT` | **`4`** | 单次 `tool_search` 默认返回条数 |
| `MCP_ACTIVATED_CAP` | **`12`** | 单 Run 内 `activatedTools` 最大留存数 |
| `TOOL_SEARCH_MAX_SCHEMA_CHARS` | **`12_288`** | 单条结果 parameters JSON 字符上限（超限不 activate） |
| `TOOL_BATCH_MAX_CONCURRENCY` | **`4`** | `ToolBatchScheduler` 只读工具受控并发度（支持同 Run 幂等去重） |
| Query 语言 | 中英文（`English or Chinese`） | `DEFERRED_TOOL_SEARCH_SYSTEM_HINT` 明确支持中英双语关键词 |
| 计数与 phase | `tool_search` **不计** tool turn；Delivery 阶段不注入 | `tool-turn-budget.ts`；`context-engineering.service.ts` 对 `tool_search` 结果**免折叠** |

## 3. 关键工程取舍与边界坑点

1. **为什么原生 Responses 路径下激活工具不追加进顶层 `tools[]`**：修改顶层 `tools[]` 会立即打断供应商前缀 KV-Cache；随 `tool_search_output` 下发 schema 既能让模型调用，又保持首轮 `tools[]` 前缀完全稳定。
2. **真调用才留存 & 字典序稳定输出**：仅被 `tool_search` 召回但未实际调用的工具不会长期滞留；暴露列表按 `publicName` 字典序稳定排序，守住 90%+ 缓存命中率。
3. **Same-Turn Activation**：同一轮 `assistant` 同时输出 `tool_search` 与具体 `mcp__*` 调用时，`Runtime` 优先执行 `tool_search` 写入 `activatedTools`，确保同轮后续调用不被 strict gate 拦截。

## 4. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题（证据） | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **K5-B 初版**<br>2026-10 ~ 11 | 全量暴露 / `MCP_DIRECT_CAP=32` 静态切分 | 首轮 `tools[]` 占 21k token（54 工具），Cache 命中仅 24%；预计算向量耗时 22.4s | 切为全量 `deferred_search`（`directCap=0`）+ 本地 BM25（`<5ms`）+ Capability Hint | 首轮 token 降 71%（6.1k），Cache 命中升至 92% |
| **原生协议与并发**<br>2026-12 | 仅 Host `function` `tool_search`、同批全串行 | 顶层 `tools[]` 仍会随激活变动；只读工具串行拖慢总耗时 | `deepseek-flash` 启用 Responses 原生 `tool_search` + `tool_search` 免折叠 + 只读 4 并发（`8df1adc`） | 进一步保护前缀缓存并提升多工具吞吐 |

## 5. 配置与测试入口

- **单测**：`apps/api/test/unit/tools/tool-exposure/`、`apps/api/test/unit/agent-runtime/tool-batch-scheduler.spec.ts`。
