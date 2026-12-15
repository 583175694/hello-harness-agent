# 50. Agent 轨迹可观测性：OpenTelemetry + Arize Phoenix

> 状态：已落地（2026-12-14）。面向研发内部排查、性能剖析与上下文调试；不向终端用户暴露，不修改数据库表结构。

## 1. 背景与技术选型

在排查复杂 Agent 多轮对话时，仅靠文本日志难以还原**跨轮次因果链路、TTFT 与解码耗时拆分、Prompt 前缀缓存命中率变化、实际编译后的上下文内容以及并发工具调用时序**。

对照 DeepSeek Harness（DSH）的 `packages/client/ui-trajectory`（前端内嵌的纯投影 Event Ledger），本项目当前核心诉求是**研发内部跨会话检索与性能/效果排查**，因此选择 **OpenTelemetry（OTel）标准埋点 + OpenInference 语义约定 + Arize Phoenix** 方案：

- **标准协议、不锁死厂商**：业务代码仅依赖 `@opentelemetry/*` 官方基础包，按 OpenInference 语义约定写入属性；未来切换 Langfuse 或 Grafana Tempo 只需调整 OTLP Endpoint。
- **单容器轻量运维**：Arize Phoenix 单容器即包含 OTLP 接收器、SQLite 持久化与 Web UI（含瀑布图、Session 串联、Playground 复现、Dataset 沉淀与 Metrics 大盘）。
- **零公网暴露面**：Phoenix 仅绑定 `127.0.0.1:6006`，同机 API 走本机回环上报；研发人员通过 **SSH 本地端口转发** 加密访问。

## 2. Span 层级与核心属性

```text
agent.run  [AGENT]  (RunExecutor.execute)
 ├── context.compaction  [CHAIN]  (ContextEngineeringService.compact，仅触发压缩时)
 │     └── compaction.llm  [LLM]  (ContextEngineeringService.runCompactionModelCall)
 ├── llm.round  [LLM]  (AgentRuntimeService.run 内每轮模型调用，与 tool.execute 并列直挂 agent.run)
 ├── tool.execute  [TOOL]  (AgentRuntimeService.runReadyToolCall，支持并发)
 ├── tool.execute  [TOOL]
 └── llm.round  [LLM]
```

### 2.1 关键自定义属性（`harness.*` & OpenInference）

| Span | 核心属性 | 用途 |
| --- | --- | --- |
| `agent.run` | `openinference.span.kind=AGENT`、`session.id`、`user.id`、`harness.run_id`、`llm.model_name`、`harness.provider`、`harness.reasoning_effort` | 跨会话与按用户/模型检索；Phoenix `Sessions` 自动按 `session.id` 串联多轮 Run |
| `agent.run`（启动与汇总） | `harness.startup_queued_ms`、`harness.startup_to_loop_ms`、`harness.model_rounds`、`harness.tool_call_count`、`harness.failed_tool_count`、`harness.prompt_tokens_total`、`harness.completion_tokens_total`、`harness.cached_tokens_total`、`harness.cache_hit_pct`、`harness.run_status`、`harness.error_code` | 区分“排队/MCP Latch 慢”还是“模型/工具慢”；直接按 Run 汇总缓存命中率与失败工具数过滤 |
| `llm.round` | `harness.round`、`harness.attempt`、`harness.reasoning_effort`、`harness.final_response_only`、`harness.tool_count`、`harness.exposed_tool_names` | 确认每轮实际暴露给模型的工具列表（排查 MCP 延迟加载与工具路由） |
| `llm.round`（完成指标） | `harness.ttft_ms`、`harness.decode_ms`、`harness.tokens_per_sec`、`harness.first_token_kind`、`harness.finish_reason`、`llm.token_count.prompt`、`llm.token_count.completion`、`llm.token_count.total`、`llm.token_count.prompt_details.cache_read`、`harness.cache_hit_pct`、`harness.estimated_input_tokens`、`harness.prompt_budget`、`harness.context_utilization_pct`、`harness.compaction_triggered` | 拆分 TTFT 与解码速度、定位第 2 轮后前缀缓存失效、监控上下文预算水位 |
| `llm.round`（消息内容） | `llm.input_messages.*`、`llm.output_messages.*`、`input.value`、`output.value` | 受 `OTEL_TRACE_CAPTURE_CONTENT` 控制，在 Phoenix `Info` 面板渲染完整编译后上下文、思考过程与 Tool Calls |
| `tool.execute` | `openinference.span.kind=TOOL`、`tool.name`、`harness.tool_call_id`、`harness.round`、`harness.tool_status`、`harness.dedup_hit`、`harness.error_code`、`input.value`、`output.value` | 工具耗时、去重命中、报错定位；超长输出可用 `harness.tool_call_id` 回查 `agent_run_tool_outputs` 原文 |
| `context.compaction` / `compaction.llm` | `harness.covered_message_count`、`harness.compaction_token_count`、`harness.compaction_version`、`llm.token_count.*` | 观测增量摘要压缩耗时、压缩后 token 与模型开销 |

## 3. 工程实现与关键保障

1. **`async *` 生成器上下文安全**：`AgentRuntimeService.run` 是异步生成器，跨 `yield` 使用 `startActiveSpan` 会破坏 Node.js `AsyncLocalStorage` 上下文。因此根 Span（`RunExecutor.execute`）与普通异步子调用（`runReadyToolCall`、`compact`）使用 `TracingService.withSpan()`，而 `llm.round` 使用显式 `startSpan()` + `finally { end() }` 挂在当前激活父上下文下。
2. **协议兼容性（OTLP Protobuf）**：Arize Phoenix 的 `/v1/traces` HTTP 接收端仅接受 `application/x-protobuf`（默认 JSON 格式的 `@opentelemetry/exporter-trace-otlp-http` 会返回 `415 Unsupported Media Type`），因此服务端采用 `@opentelemetry/exporter-trace-otlp-proto`。
3. **非阻塞异步导出**：使用 `BatchSpanProcessor`（`maxQueueSize=512`、`scheduledDelayMillis=1000`、`timeoutMillis=3000`），Phoenix 不可用或重启时仅在后台静默丢弃，绝不阻塞或拖垮 Agent 主链路；`OTEL_TRACING_ENABLED=false` 时完全 no-op。进程优雅停机时通过 `OnModuleDestroy` 刷出缓冲 Span。
4. **脱敏与截断**：[tracing.sanitize.ts](../apps/api/src/tracing/tracing.sanitize.ts) 对 `Bearer` Token、`sk-` 密钥及常见 JSON/KV 敏感字段统一替换为 `[REDACTED]`，单属性超过 `OTEL_TRACE_MAX_ATTR_CHARS`（默认 `16384`）自动截断并附带原长度标记。
5. **数据库侧 TTFT 同步留痕**：在不改表结构的前提下，扩展 `modelRoundObservationSchema`（`firstTokenAtMs`、`firstTokenKind`）及 `RunRepository.finishStep`，将每轮 TTFT 同步写入 `agent_run_steps.metadata`。

## 4. 配置项与日常使用

环境变量（见 `.env.example` 与 `apps/api/src/bootstrap/env.schema.ts`）：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `OTEL_TRACING_ENABLED` | `false` | 总开关；关闭时零开销 |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | `http://127.0.0.1:6006/v1/traces` | OTLP/HTTP Protobuf 上报地址 |
| `OTEL_SERVICE_NAME` | `hello-harness-agent-api` | OTel `service.name` |
| `OTEL_TRACE_PROJECT_NAME` | `hello-harness-agent` | Phoenix Project 名称（`openinference.project.name`） |
| `OTEL_TRACE_CAPTURE_CONTENT` | `true` | 是否采集 Prompt / 回复 / 工具入出参正文 |
| `OTEL_TRACE_MAX_ATTR_CHARS` | `16384` | 单属性最大字符数 |

### 常用 Phoenix 筛选表达式

- 查所有失败 Run：`parent_id is None and status_code == 'ERROR'`
- 查第 2 轮后前缀缓存命中率低于 50%：`span_kind == 'LLM' and attributes['harness.round'] > 1 and attributes['harness.cache_hit_pct'] < 50`
- 查上下文预算占用超过 85%：`span_kind == 'LLM' and attributes['harness.context_utilization_pct'] > 85`
- 查慢工具（> 3 秒）：`span_kind == 'TOOL' and latency_ms > 3000`

### 相关文件

- 追踪模块：`apps/api/src/tracing/tracing.module.ts`、`apps/api/src/tracing/tracing.service.ts`、`apps/api/src/tracing/tracing.sanitize.ts`
- 埋点位置：`apps/api/src/runs/run.executor.ts`、`apps/api/src/agent-runtime/agent-runtime.service.ts`、`apps/api/src/context-engineering/context-engineering.service.ts`
- 部署配置：`dev/phoenix-local/docker-compose.yml`、`dev/phoenix-local/README.md`、`deploy/OPERATIONS.md`
- 单元测试：`apps/api/test/unit/tracing.service.spec.ts`、`apps/api/test/unit/tracing.sanitize.spec.ts`
