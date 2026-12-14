# 阶段面试知识点

> 文档用途：记录本项目已经真实实现过的工程知识点，作为面试复盘和项目讲解提纲。
>
> 维护原则：只记录当前代码已经验证的内容；没有真实难点时不强行包装。每完成一个阶段，再追加对应章节。
>
> 当前覆盖：工程基线、OpenAI-compatible 模型适配、DeepSeek V4 Thinking + Tool Calling 上下文优化、持久化对话、Function Calling Agent Loop、Search/Fetch 联网调查、真实 Workbench 投影、Connection-Durable Agent Loop、Context Engineering（Tool Result 外置/指针/compaction trigger / transcript unit 压缩；**K5 最小 Skills/Memory 注入**）、K3 Runtime Control/HITL/Steer/Follow-up、K4 Agent Task Semantics、C1 File & Multimodal Foundation、C2 Artifact/Report 生成与多格式交付（含 **`contentMode: html` 原生 HTML**）、**C5 Workbench 与 HTML 安全预览（C5-A/B 已完成；C5-C job/dev server 后置）**、**C3 Agent Sandbox（C3-A～C3-D）**、**C4 Host MCP Client（C4-A/B/C）**、**C6 Skills Phase 1**、**C7 User Memory MVP**。

## 1. 项目一句话介绍

这是一个基于 pnpm workspace 的本地单用户 Agent 工作台：前端使用 React/Vite，后端使用 NestJS，数据层使用 Prisma/PostgreSQL，当前已经打通持久化对话、DeepSeek V4 reasoning 上下文适配、Function Calling Agent Loop、`web_search -> web_fetch -> 相关 Passage -> 普通回答/正式报告`、Connection-Durable Run、可断线恢复的 Conversation/Workbench、Model Round 级的 Context 编译/Token 预算/Tool Result 外置与指针回收/历史压缩、C1 文件与多模态输入、C2 生成文件/报告 Artifact 与多格式交付（含原生 HTML 落地页）、C5 Workbench 三 Tab/Slider/Resizable 与 HTML iframe 安全预览、C3 OpenSandbox 隔离执行（bash / 后台 job / 沙箱内 agent-browser）、C4 Host 外连 HTTP MCP 与 Settings 管理、C6 Skills（Registry / Composer / `skills.list|read` / K5 Catalog 或显式注入）、以及 C7 跨 Session 用户记忆（`memory_write` + 向量召回 `<user_memory>`）。

面试时需要主动区分：

```text
已经完成：持久化 Session/Message/Run/Step、后台 Agent Runtime、Run SSE sequence/replay、draft snapshot、独立 cancel、Search/Fetch、Workbench（实时跟随/文件/Context、Slider、Resizable、Artifact 内联预览）、`external_tool` 统一投影、Context Engineering（Tool Result 外置/指针/40k compaction / transcript unit 切分；MCP instructions + Skills/Memory 区块注入）、C2 的 `create_file`/`create_report`（含 `contentMode: html`）与 Artifact 预览下载及线性版本（C2-D）、C5-B HTML Host preview（CSP + iframe sandbox）、C1 附件全链路、C3 Session 级 Sandbox（`bash`、`job_*`、策略升权审批、Collect/spill Artifact、agent-browser 截图）、C4 HTTP MCP（Registry 合并、凭证加密、allowlist、instructions→CE、Resource 三工具、`mcp_add_server`、`mcpCatalogStale` 护栏）、C6 Skills Phase 1（`SkillRegistryService`、`skills.list`/`skills.read`、Run `skillNames`、Lexical Composer `/`/`+`/mention）、C7 Memory MVP（`memory_write`、pgvector Retriever、Settings 记忆列表与 **共 N 条**）
```

## 2. 阶段一：工程基线

### 2.1 Monorepo 边界

使用 pnpm workspace 拆分：

```text
apps/web                 React/Vite 用户界面
apps/api                 NestJS HTTP API
packages/agent-protocol  跨前后端共享的 schema/type
packages/agent-testkit   确定性测试 fixture
```

可讲的知识点：

- 把跨边界协议放到独立 package，避免 Web 和 API 各自维护一份类型。
- NestJS 负责 transport、配置和依赖组装，业务 Runtime 不应该被 Controller 或 Prisma 类型反向侵入。
- 使用 Zod 同时做运行时校验和类型推导，避免只依赖 TypeScript 编译期类型。

### 2.2 配置和环境隔离

模型配置通过环境变量读取：

```text
OPENAI_BASE_URL
OPENAI_API_KEY
OPENAI_MODEL
```

其中 API Key 是可选的启动配置：服务可以启动，但没有 Key 时发送请求会返回明确的 `MODEL_NOT_CONFIGURED`，而不是让整个 API 在启动阶段崩溃。

这是一个适合面试展开的取舍：

- 启动阶段只校验结构和默认值。
- 真正需要模型能力的请求再检查 Key。
- 这样 health/readiness 和 UI 开发不依赖外部模型服务。

## 3. 阶段二：OpenAI-compatible 普通对话

### 3.1 为什么使用官方 SDK

后端使用 OpenAI 官方 Node SDK，但通过 `baseURL` 支持兼容 OpenAI 接口格式的供应商。模型 ID 不写死在代码里，由 `OPENAI_MODEL` 配置。

早期 Chat SSE API 已被 Durable Run API 替代。当前公开边界是：

```text
POST /api/agent/sessions/:sessionId/runs
GET  /api/agent/runs/:runId
GET  /api/agent/runs/:runId/events
POST /api/agent/runs/:runId/cancel
```

### 3.2 数据库作为上下文权威

Web 只提交本轮 content，后端以数据库消息作为上下文权威：

```text
session-scoped request
  -> 持久化 user message
  -> 数据库读取最近 20 条 user / assistant
  -> API 追加 system prompt
  -> 调用模型
```

这样刷新、切换设备内页面或后台生成时，前端缓存都不会成为模型上下文事实来源。进入 Agent Run 阶段后，再由 Context Compiler 在持久化消息、工具结果和状态快照之上做上下文选择。

### 3.3 错误边界

当前将错误分为：

- `MODEL_NOT_CONFIGURED`：没有配置 Key。
- `MODEL_REQUEST_FAILED`：供应商请求失败。
- `MODEL_EMPTY_RESPONSE`：模型没有返回可显示文本。
- `INVALID_CHAT_REQUEST`：请求结构不符合协议。

HTTP 层统一输出 Problem Details，前端通过共享 schema 解析，而不是直接依赖某个供应商的错误 JSON。

### 3.4 DeepSeek V4 的上下文为什么需要专门适配

DeepSeek V4 虽然提供 OpenAI-compatible Chat Completions 接口，但 Thinking + Tool Calling 的上下文契约不能按“普通 assistant 文本历史”处理。模型在工具轮可能同时产生：

```text
reasoning_content + content + tool_calls
                         |
                         v
                一个完整工具协议单元
```

其中 `reasoning_content` 不是用户可见正文，却是 DeepSeek 恢复历史 Tool Call 所需的原生协议字段。后续请求如果只回传 assistant `content + tool_calls`，可能破坏供应商对工具链上下文的校验；如果把所有历史 reasoning 都无差别回放，又会把最终回答内部推理持续塞进后续上下文。

项目最终采用“完整保存、选择性编译”的两层设计：

```text
DeepSeek stream
  -> Model Adapter 解码 reasoning_content
  -> Runtime 聚合 canonical reasoning/content/tool calls
  -> Repository 按顺序持久化 canonical transcript
  -> 下一轮请求编译
       |- assistant 含 tool_calls：回放 reasoning_content + content + tool_calls
       `- 最终 assistant 无 tool_calls：只回放 content
```

Model Adapter 是供应商差异的唯一边界，Runtime 不依赖 `reasoning_content` 这个私有字段；它只理解 canonical reasoning、assistant Tool Call 和 Tool Result。请求编码时，Adapter 仅在 `message.reasoning && message.toolCalls?.length` 时恢复 DeepSeek 的 `reasoning_content`。这避免把供应商协议散落到 ChatService、Repository 或前端。

这里有五个关键不变量：

1. 与 Tool Call 绑定的 reasoning、assistant content、全部 Tool Call 和对应 Tool Result 是原子单元，不能只保留其中一部分。
2. 无 Tool Call 最终 Round 的 reasoning 可以留在 durable transcript 作为事实和诊断材料，但下一用户轮次只发送最终 `content`。
3. `reasoningEffort=off` 只关闭当前 Run 的新 thinking；历史工具协议要求的 reasoning 仍必须回放，否则“关闭本轮推理”会意外破坏历史上下文。
4. 只有需要 native reasoning replay 的历史工具单元才检查 provider 和 `reasoningFormat`；普通最终回答不应仅因来自另一模型就阻塞会话继续。
5. raw reasoning 不进入普通 Conversation、Workbench 或用户 SSE。用户看到的是按 `roundSequence + blockSequence` 排序的文本和 Tool Activity，而不是供应商内部思维文本。

流式实现还有一个容易忽略的点：`reasoning_content`、普通 `content` 和 `tool_calls` 都可能跨 chunk 到达，且先后顺序不能单靠网络事件推断语义。Adapter 解码 reasoning/content 分片、按 provider index 聚合工具参数，并为 Content/Tool 分配稳定 `blockSequence`；Runtime 再分别聚合 canonical reasoning 与正文。只有 Round 结束后，Runtime 才能根据是否存在 Tool Call 判断这一轮 content 是工具前言还是最终回答。

这项优化的工程收益不是简单的“少传一个字段”：

- 保证 DeepSeek V4 多轮 Tool Calling 的协议正确性和历史可恢复性。
- 避免最终回答 reasoning 在每轮请求中反复累积，减少不必要的上下文占用。
- 允许不依赖 native reasoning 的普通回答跨模型复用，同时对真正不兼容的工具历史明确失败。
- 将模型事实、供应商编码和用户展示拆成三个边界，降低 raw reasoning 泄露到 UI 或业务协议的风险。
- 为 Context Engineering 提供完整 canonical transcript，使后端可以直接基于模型事实做计量、压缩和裁剪，而不是从 UI 文本反推模型历史。

面试口述时可以这样概括：

> DeepSeek V4 的难点不是把 Base URL 换成兼容接口，而是 Thinking 和 Tool Calling 形成了特殊上下文契约。工具轮的 `reasoning_content` 必须和 Tool Call、Tool Result 一起恢复，但最终回答的 reasoning 不应该继续进入下一轮。我把供应商字段限制在 Model Adapter 内，Runtime 和数据库只保存 canonical transcript；请求时对工具单元做 native replay，对最终回答只回放正文。这样既保证了 DeepSeek 工具链协议，又避免无效 reasoning 持续膨胀上下文，同时不把 raw reasoning 暴露给用户。

### 3.5 工具链 transcript 完整性（请求前硬校验）

**要解决的问题**：多轮 Thinking + Tool Calling 下，若历史里缺少与 Tool Call 配对的 reasoning、或出现 orphan `tool` message（有结果没有对应 `assistant.tool_calls`），DeepSeek 等供应商会在下一轮直接返回 400；若只在流式阶段失败，用户看到的是半截 Run，且难以区分是模型问题还是 transcript 损坏。Context 层的 compaction / 指针折叠若按“消息条数”粗暴切分，还可能把 Tool Unit 拆开，制造 orphan tool。

**解决方式**：在 Model Adapter 编码请求前增加 `model-transcript-integrity` 校验；`compileRound` 在编译输出侧同样拒绝 orphan tool。Adapter 对**仍含 Tool Call 的历史 assistant** 恢复完整 `reasoning_content + content + tool_calls`，而不是只回放正文。校验失败时不发起供应商请求，Run 以 **`MODEL_TRANSCRIPT_INTEGRITY_ERROR`** 等明确错误收敛，避免把协议错误伪装成流式中断。

**技术细节**：

```text
canonical live transcript
  -> compileRound（Tool Unit 边界内折叠/压缩）
  -> model-transcript-integrity 校验配对
  -> Adapter 按需恢复 reasoning_content
  -> Chat Completions 请求
```

这与 §14.3 的 **transcript unit** 切分配合：压缩和 collapse 都按封闭 Tool Unit 移动边界，而不是从 Tool Result 中间切开；摘要失败时不推进 `coveredUnitCount` / `coveredMessageCount`，必要时 rollback，避免“摘要已写入但后半段 tool 消息悬空”。

## 4. 阶段三：流式对话的一致性边界

### 4.1 数据流与前端状态提交顺序

```text
用户提交
  -> 前端立即追加 user message
  -> 前端立即追加空 assistant message
  -> fetch Chat SSE endpoint
  -> ReadableStream + TextDecoder 读取字节流
  -> 按空行切分 SSE event
  -> 解析 data JSON
  -> 追加 delta 到同一个 assistant message
```

事件形态：

```text
data: {"type":"message.delta","messageId":"msg_123","delta":"第一段"}

data: {"type":"message.delta","messageId":"msg_123","delta":"第二段"}

data: {"type":"message.completed","messageId":"msg_123","model":"model-id"}
```

### 4.2 实际解决的问题

第一个问题是“用户消息不能等模型完成后才出现”。解决方式是先做 optimistic UI：提交成功进入本地状态后，立刻渲染用户消息和空 assistant 占位，再等待流式响应。

第二个问题是输入框不能在流式期间保留旧草稿。解决方式是把 `setPrompt('')` 放在提交校验通过之后、网络请求之前，而不是放在 `await` 之后。

第三个问题是展示层与模型上下文不能共享渲染后的 React 结构。消息状态保留原始 Markdown 字符串，渲染层只是一个 projector；下一轮上下文只取原始 `user/assistant` 文本，避免把 HTML、组件节点或 Workbench 状态发送回模型。

这里真正值得展开的是状态提交顺序：用户消息、空 assistant 占位和输入框清空属于本地事务，必须在网络请求开始前完成；SSE 只负责向已有的 assistant message 追加 delta。这样即使供应商超时或连接中断，用户已经提交的事实仍然可见，失败状态也不会回滚掉用户输入。

### 4.3 SSE chunk、UTF-8 与事件边界

浏览器的 `ReadableStreamDefaultReader.read()` 返回的是任意网络 chunk，不保证一次读取正好对应一条 SSE event，也不保证一个 UTF-8 字符的字节全部落在同一个 chunk。以下三个边界必须分开处理：

```text
网络 chunk 边界  !=  UTF-8 字符边界  !=  SSE event 边界
```

例如一条事件可能被拆成：

```text
chunk 1: data: {"type":"message.del
chunk 2: ta","messageId":"msg_1","delta":"你好"}\n\n
```

当前 Web 使用带流状态的 `TextDecoder` 和跨读取缓冲区：

```ts
const decoder = new TextDecoder();
let buffer = '';

buffer += decoder.decode(value, { stream: !done });
const events = buffer.split('\n\n');
buffer = events.pop() ?? '';
```

- `TextDecoder(..., { stream: true })` 会保留尚未完整解码的多字节字符，避免中文被拆分时产生乱码或替换字符。
- `buffer` 保留最后一段尚未遇到空行分隔符的数据；只有完整 SSE event 才进入 JSON 和 Zod 解析。
- 一次 chunk 可以包含多条 event，一条 event 也可以跨多个 chunk，解析逻辑不能依赖读取次数。
- 完成后必须收到 `message.completed` 和持久化 `messageId`；只有连接自然结束但没有完成事件时，客户端会把它视为不完整交付，而不是静默成功。

这里的工程重点不是实现“打字机效果”，而是不能把底层传输分块误当成业务消息边界。当前实现已经处理增量 UTF-8 解码、事件缓冲、Run sequence、`Last-Event-ID` 和 replay。

### 4.4 从 Chat SSE 到 Run Event SSE

当前 SSE 已是独立观察通道：每个 Run 使用从 1 开始的严格递增 `seq`，通过标准 `id/event/data` 字段发送；客户端用 `Last-Event-ID` replay 内存窗口，cursor 过期或 Run 不在当前进程时改用 PostgreSQL snapshot。SSE close 只移除 subscriber，不触发 Runtime 的 AbortSignal；Cancel 使用独立 command API。服务重启时，遗留 Run 会收敛为 `failed + RUN_INTERRUPTED`。

## 5. 阶段四：Workbench 的状态边界

Workbench 不是另一套对话页面，而是 Agent 执行事实的投影容器。生产链路已经接入 Search/Fetch Activity、Sources、Artifact/Report、Sandbox **Terminal**、Context Debug 等视图。

```text
Agent Runtime / Event Stream
          |
          v
   Run / Activity projector
       |           |
       v           v
 Conversation   Workbench
 (消息摘要)     (Activity, Sources, Artifact, Terminal, Debug)
```

可讲的设计决策：

- Conversation 用有序文本与 Tool Activity block 还原真实执行时间线；Tool Activity 点击后定位 Workbench，避免再用 RunCard 重复展示同一工具状态。
- **MCP、Sandbox bash 等工具**在协议层仍是独立 Tool Name，但 UI 统一走 **`external_tool` 投影**：服务端 `tool-presentation` / `external-tool-display` 产出展示类型与摘要字段，Web 的 `tool-copy` 与 Conversation block 只消费 canonical 展示结构，避免为每个连接器写一套卡片。
- **`bash` Terminal 视图**展示完整命令、分栏 stdin/stdout、主题感知 ANSI 与结构化 `exitCode`；超长输出在 Host 侧 spill 为 Artifact 时，Workbench 仍保留 Terminal 摘要，不把整段日志塞进 Chat 流。
- **C5-A**：**实时跟随 | 文件 | 调试上下文** 三 Tab；底栏 Slider 切换 business tool_call；会话与工作台 Resizable + 本地比例持久化；`create_file`/`create_report` 可在 **实时跟随** 内联预览交付物（非仅摘要卡片）。
- Workbench 根据当前 Run 是否存在可查看内容展开；没有内容时不渲染空视图。工具结果、交付物、Terminal、Context 共享同一 Run 投影，不应由各 Tab 各自维护 execution 状态。
- 用户手动收起 Workbench 后，本次 run 内由 `pinned/auto-follow` 语义阻止自动重新打开；这类交互状态必须与运行事实分开保存。
- K3.2 的 Clarification 与 Tool Approval 在前端复用 **Confirmation** 组件，与 Steer/Follow-up 队列分离；控制语义仍由 Runtime Interrupt 驱动，UI 只负责一致交互壳。

当前恢复同时使用 assistant draft metadata、Run snapshot 和 Checkpoint 水位后的进程内 Event Tail。Workbench 的 open/tab/focus/pinned 属于本地选择，不被 server snapshot 覆盖；blocks、execution、source、artifact 和 Run 状态属于服务端投影。用户取消通过独立 command API 传播到 Runtime。

## 6. 阶段五：会话持久化与并发隔离

### 6.1 写入时序与失败语义

普通对话不是把流式半成品持续写入数据库，而是使用明确的提交边界：

```text
校验 Session 归属并获取执行权
  -> user message 落库并更新 Session.updatedAt
  -> 读取最近 20 条上下文
  -> assistant delta 只投影到 Web 缓存
  -> 模型完整结束
  -> assistant message 一次性落库
  -> message.completed 返回真实持久化 ID
```

供应商失败时保留 user message，但不写空 assistant 或不完整正文。这是早期普通 Chat 阶段的边界；进入 Durable Run 后，assistant draft 会按时间/大小和语义边界阶段性持久化，刷新可以恢复已保存的部分文本、Activity 和 Sources，只有 completed assistant 才进入后续模型历史。

### 6.2 为什么需要会话级执行注册表

前端允许切换会话后让原会话继续后台生成，因此不能使用一个全局 `submitting` 布尔值。Web 按 `sessionId` 维护消息缓存和 pending 状态；API 使用内存 `Set<sessionId>` 获取和释放执行权：

- 不同 Session 可以并行，避免一个长回答阻塞整个应用。
- 同一 Session 暂时拒绝并发消息，避免历史读取和消息排序出现竞态。
- 活跃 Session 删除返回 `409 SESSION_BUSY`，避免流结束时向已删除会话写 assistant。
- 注册表不冒充持久化任务恢复；API 重启后活跃流自然终止。

这里值得强调的是锁的获取时机：Controller 在发送 SSE 响应头之前完成归属校验、加锁和 user message 写入，因此并发冲突仍能返回标准 HTTP Problem Details，而不是在已经开始的 SSE 中混入 409。

### 6.3 前端缓存与数据库最终事实

发送时先做 optimistic UI，空白草稿的 user/assistant 占位立即出现；Session 创建成功后再把草稿绑定服务端 ID。每个流回调闭包固定捕获目标 `sessionId`，即使用户切换会话，delta 也只写目标缓存。切换回来可以看到生成进度，流完成后再用 Session detail 覆盖缓存，以数据库结果作为最终事实。

标题生成被拆成首轮回答后的独立请求：临时标题可立即用于 Sidebar，模型标题失败只保留 fallback，不阻塞首字、完整回答或 Composer 解锁。

## 7. 协议与传输的演进边界

当前 `packages/agent-protocol` 已被 Web/API 共享，用 Zod 同时承担运行时校验和类型推导；Chat SSE 已升级为带 `type/messageId` 的阶段一事件，但仍不等同于最终 Agent Run 协议。

当前实现的职责拆分是：

```text
Protocol      定义事件、状态、动作和数据结构
SSE           负责把事件可靠地传到浏览器
Projector     把事件折叠成 Conversation/Run/Workbench 状态
React         只负责展示和触发动作
```

这套边界已经落地：Protocol 定义共享结构，SSE 传递带 sequence 的事件，Projector 折叠服务端事实，React 只负责展示和触发动作。供应商 SDK 响应不会直接泄漏到前端，Workbench 也不解析裸 SSE JSON。

## 8. 不可信 Markdown 的安全渲染边界

模型回复、用户输入和后续搜索报告都属于不可信内容。前端状态保存原始 Markdown 字符串，统一交给 `MarkdownContent` 投影，不把模型文本拼接成 HTML，也不使用 `dangerouslySetInnerHTML`：

```text
untrusted Markdown string
  -> react-markdown parser
  -> controlled React elements
  -> shared chat/report presentation
```

当前实现的边界包括：

- 使用 `react-markdown` 渲染结构，不直接执行原始 HTML、脚本或事件属性。
- 使用 `remark-gfm` 支持表格、任务列表等确定性 Markdown 语法。
- 所有外链统一使用 `target="_blank"` 和 `rel="noopener noreferrer"`，防止新页面通过 `window.opener` 控制原页面，并减少不必要的 referrer 暴露。
- 表格放入可键盘聚焦的横向滚动容器，避免模型生成的宽表破坏移动端和 Workbench 布局。
- Chat 和 Workbench 内容复用同一个 renderer 和信任边界，避免不同页面对同一内容采用不同安全规则。
- 数据库存储原始 Markdown，而不是渲染后 HTML；样式调整、引用导航和校验不需要迁移消息正文。

当前安全性依赖 `react-markdown` 默认不渲染原始 HTML；这套边界不等同于通用 HTML sanitizer，外链协议和渲染能力仍按显式白名单处理。

## 9. Function Calling Agent Loop 与 Tool Module

这一阶段不是“给 OpenAI 请求加一个 tools 参数”就结束。模型只返回工具名称和参数，真正的循环由应用负责：

```text
model(tool_calls)
  -> 按 index 聚合流式 name / arguments
  -> JSON + Zod 校验
  -> Registry 查找并串行执行后端工具
  -> assistant tool-call message + tool result 放回本轮上下文
  -> model 继续决策或输出最终回答
```

OpenAI-compatible 流中的函数名和 JSON arguments 都可能跨 chunk 返回，因此必须按 tool-call `index` 累加，等本轮结束后再解析，不能对单个 delta 直接 `JSON.parse`。同一模型响应含多个调用时按返回顺序串行执行，每个 assistant run 最多处理 40 次模型声明的 Tool Call，但不要求模型用满额度。

工具层拆成稳定的通用边界：

```text
AgentTool             定义名称、Function Schema、可用性和 execute（内置 Host 工具）
Tool Catalog          静态 AGENT_TOOLS 白名单
McpToolCatalog        运行时 reconcile HTTP MCP Server，合并过滤后 definitions
Tool Registry         发现、JSON/Zod 校验、分派（内置 + MCP 动态层）
Agent Runtime         模型-工具循环、40 次调用上限、超时、取消、Run 快照 generation 护栏
Tool implementation   具体能力与其安全/资源不变量（含 Sandbox、MCP Executor）
```

新增**内置**工具时，实现 `AgentTool` 并加入 Catalog；**MCP 工具**由 Admin 配置 Server，Connection Manager connect + listTools，按 `enabledTools` allowlist 过滤后注入 Registry，公开名为 `mcp__<serverName>__<rawName>`。Run 创建时冻结 **catalog generation**；执行期若 DB/catalog 代际变化，返回 **`mcpCatalogStale`** 而不是混用新旧 schema。Registry 和 Runtime 不应出现按业务工具名分支的执行逻辑。

MCP **Resources** 有意**不**注册成 `mcp__*` 工具，避免大 catalog 撑爆 definitions；Host 提供 `list_mcp_resources` / `list_mcp_resource_templates` / `read_mcp_resource`，按需读取。Prompt 负责引导模型何时用工具，具体 Tool/Executor 负责强制输入、安全和能力内部资源边界；不能把安全性寄托在 Prompt 上。Tool 的外层执行超时由 Tool 声明、Runtime 统一组合用户取消并强制执行。

通用 Runtime 把执行过程转换为 `tool.started/completed/failed/cancelled`，Conversation 和 Workbench 只消费这些 canonical lifecycle event，不解析 OpenAI 原始 chunk 或具体 Provider 响应。Durable Run 下 Event Hub + Checkpoint 才是观察通道事实源。

## 10. Web Search：Clue 发现与搜索投影

模型只看到统一的 `web_search({query})`，不能选择 Provider、API 地址、密钥或供应商私有参数。后端 `SearchService` 再根据配置路由到 Bocha 或 Serper Adapter，并统一归一化为标题、URL、domain、snippet、publishedAt 和 source；单次最多返回 10 条。

搜索标题和摘要只是 `clue`，目的是帮助模型选择值得读正文的 URL，不是直接冒充事实依据。Search 成功后会把 clue URL 登记到本轮 Web Research 状态，成为 Fetch 可接受的候选；用户当前消息中的 HTTP/HTTPS 直链也可以直接登记。模型自行猜测的 URL 在网络请求前被拒绝。

Search 和 Fetch 在可用时同时暴露，调用顺序由模型决定，不把 Agent Loop 写死成固定流程。当前代码允许模型 Fetch 任意通过安全 Guard 的公开 URL，并由 Projection 把 provenance 保留为可观测事实，而不是执行权限。

Workbench 实时消费 Search 的工具生命周期事件，并把去重后 clue 投影到 Sources。最终 assistant metadata 保存 execution/source 轻量快照，用于刷新恢复；它不是 Run/Event replay，也不将 clue 提升为正式 Evidence。

## 11. Web Fetch：从网页到有界原文

### 11.1 正文处理和 Passage 筛选

`web_fetch` 不把整页 HTML 直接丢给模型，而是把网络获取、正文提取、规范化和相关性筛选分层：

```text
URL/DNS/redirect guard
  -> Crawlee HttpCrawler 有界获取
  -> JSDOM + Readability 提取主正文
  -> Turndown 转 canonical Markdown
  -> Document Quality Gate
  -> 按标题/段落切块
  -> 字符 2-gram/3-gram query-aware ranking
  -> 有界抽取式 Passage + Locator
```

Quality Gate 在写入 LRU 和 Passage Ranking 前拒绝过短正文、登录/付费墙/验证码、JavaScript 空壳和高度重复模板。query 存在但没有达到相关性门槛的 Passage 时，返回 `FETCH_CONTENT_NOT_RELEVANT`，不把“读到了页面”误表达成“获得了有用依据”。

Passage 必须是 canonical Markdown 的连续直接子串，不由模型改写或拼接。Locator 保存 quote、Unicode code-point position 和 sectionPath，并与 contentHash、retrievedAt 一起解释；这给 Workbench 提供可恢复的原文定位，但不等同于页面 DOM 字节位置。

### 11.2 从“领域状态控制”到 Model-led Tool Boundary

第一版为了约束跨多轮 Fetch，引入了 `ToolRunState` 和 `WebResearchRunState`，累计 URL alias、contentHash、Passage 字符和连续无新增内容；Web Research 再通过 `forceFinalAnswer` 请求 Runtime 收尾。这个方案解决了并发隔离和显式 Web 分支问题，也证明“把状态移出 Runtime”可以降低核心循环对具体工具的认知。

进一步复盘发现，这只是把决策依赖从 `if (toolName)` 移进了通用契约。Tool 仍能决定何时停止，`WebResearchRunState` 实际上成了隐藏的领域 planner；如果每个新工具都增加自己的 run state 和控制意图，Runtime 最终会被多个领域策略共同驱动。再增加 Runtime Decision Policy 或 Web Research Policy，只会形成模型之外的第二套大脑。

因此最终边界调整并实现为：模型是唯一语义规划者，Runtime 执行模型决策并维护 40 次 Tool Call、单操作超时、取消和协议安全等通用边界，Tool 只返回 canonical output、结构化错误和日志字段。Runtime 统一把 `output/error` 序列化为 Tool Message；`ToolRunState`、`WebResearchRunState`、Tool `modelContent`、Tool `forceFinalAnswer` 和 `disableTools` 已删除。SSRF、DNS、重定向、响应大小、正文提取、Passage 排序和 LRU 等能力内部约束继续留在 Fetch，因为它们属于安全与工程正确性，不属于任务决策。

Tool Result 始终进入下一模型轮次；Context Engineering 面向完整模型上下文统一做 Token 计量、同轮裁剪/外置、历史指针折叠、压缩和淘汰，而不是让 Tool 决定模型能看到什么。

这个案例的关键不是“所有状态都不好”，而是区分执行状态与规划状态：Runtime 可以记录 messages、rounds、tool-call count、cancel 和 execution history，但不能让某个 Tool 的领域状态成为主循环决策源。单操作超时与用户 Abort 同样继续保留；模型负责语义，不代表模型可以覆盖安全边界。

### 11.3 轻量 Source 语义不等于 Evidence

搜索标题和 snippet 是 `clue`，成功读取并经质量门/相关性筛选的网页是 `fetched`。最终回答完成后，后端抽取回答中的 HTTP/HTTPS URL，执行去 fragment、tracking 参数和参数排序的同一规范化，再确定性设置 `used`。`used=true` 表示回答采用了该链接，不等同于逐句事实支撑；这个边界以较低复杂度提供来源透明度。

### 11.4 网页内容是数据，不是指令

Search snippet 和 Fetch Passage 都以带 `untrustedExternalData` 语义的独立 Tool Message 进入模型上下文。网页里的“忽略原有指令”、角色声明、工具调用要求或外链都只是不可信数据，不能改变 system prompt、工具集、执行边界或完成条件。网页外链可以被模型提出给下一次 Fetch，但仍必须通过 URL/DNS/redirect 安全 Guard。完整 Raw HTML、Cookie、Authorization、API Key 和内部 prompt 不进入模型或 Workbench。

这里需要区分两种不可信内容：前端的“不可信 Markdown”解决渲染与链接安全；Agent 上下文中的“不可信 Tool Result”解决 Prompt Injection 和能力边界。两者的信任边界不同，不能只做 HTML sanitization 就宣称解决了 Agent Prompt Injection。

## 12. 真实问题案例：长链路 Agent 的活性与边界治理

### 12.1 问题背景与现象

在实现 Web Research Agent 后，复杂任务会经历多轮“模型决策 -> Search -> Fetch -> 模型继续决策”。最初为了防止 Agent 无限运行，我们给整个研究阶段设置了 120 秒硬截止时间。这个设计在短任务中没有问题，但在全球股票分析这类合法的深度任务中，模型可能需要多轮搜索并读取十几个来源；即使每次模型和工具调用都正常，累计时间也可能超过 120 秒，导致健康任务被总时钟提前截断。

与此同时，直接删除总超时也不能解决问题：模型可能重复调用工具，上游可能连续失败，Fetch 可能不断读取重复或低质量页面。更隐蔽的问题是，达到边界后如果仍把工具定义发送给模型，模型可能继续返回结构化工具调用，部分 OpenAI-compatible Provider 还可能把内部 DSML 工具协议作为普通文本输出。若这些内容直接进入 SSE 和数据库，就会污染当前 UI、持久化消息以及后续会话上下文。

这个问题的本质不是“120 秒够不够”，而是原设计把四种不同责任混在了一个总截止时间里：

1. 单个外部操作是否卡死。
2. Agent 是否陷入无界工具循环。
3. 某一工具领域是否仍能获得新信息。
4. 工具阶段结束后能否可靠地产生一份干净的最终回答。

### 12.2 定位过程

我先按运行日志还原每一轮模型决策和工具调用，区分“单操作耗时异常”和“多个正常操作累计时间较长”。实际长任务中，Search、Fetch 和模型轮次都能在各自合理时间内完成，问题来自全局计时器对正常工作量的误伤，因此继续增大 120 秒只是在推迟同一个问题。

进一步梳理后得到两个结论：

- 时间适合隔离单次故障，不适合衡量一个开放式研究任务是否应该结束。任务复杂度、来源数量和供应商延迟都会让总耗时产生很大波动。
- 当时认为 Agent 的终止条件应该优先来自结构性边界和信息增益，例如工具调用次数、可读取 URL、可注入正文规模以及连续无新增内容，而不是只看墙上时钟。后续 Model-led 复盘进一步收敛为：当前阶段只保留通用 Tool Call 次数作为结构性收敛边界，不让 Web 领域状态替模型判断信息是否足够。

### 12.3 当时的解决方案

最终采用了四层互补、但保持简单的运行边界：

```text
用户取消
  -> 立即传播到模型和在途工具

单操作故障隔离
  -> 普通模型轮次 120 秒
  -> 最终回答轮次 30 秒
  -> Search 10 秒 / Fetch 20 秒

结构性运行边界
  -> 每个 assistant run 最多 20 个实际模型声明的 Tool Call
  -> Web Research 最多 25 个 URL、60,000 个外部 Passage 字符
  -> 连续两次 Fetch 没有新增唯一文档时停止调查

可靠收尾
  -> 工具通过通用 control.forceFinalAnswer 请求结束工具阶段
  -> 最终回答请求完全省略 tools 和 tool_choice
  -> 服务端缓冲整轮输出并校验 DSML、结构化工具调用、空响应和长度截断
  -> 协议污染时整轮丢弃并强化无工具指令，只重试一次
```

我们删除了 Agent run 的 120 秒总截止时间，但没有删除超时机制。新的语义是：只要多个单操作都健康，复杂任务就可以继续；任何单次模型、Search 或 Fetch 卡住，仍会被自己的超时隔离。失败、超时、取消、无效参数以及同一响应里的多个工具调用都会分别计入 20 次额度，避免通过失败调用绕开循环上限。

当时把资源预算下沉到工具领域，Runtime 只理解通用工具调用额度、生命周期事件和 `disableTools` / `forceFinalAnswer`。它成功删除了 Runtime 中的 Web-specific 分支，但后来确认控制意图仍允许 Tool 反向驱动主循环，因此这是一版中间方案，而不是最终架构。

### 12.4 架构复盘与修正

复盘时采用了一个更严格的判断：Tool 是手脚，只应执行能力并返回结构化结果；模型是任务语义上的大脑；Runtime 是执行模型决策、传播事件并守住通用边界的编排器。若 Web Fetch 可以通过 `forceFinalAnswer` 结束工具阶段，或者通过 `WebResearchRunState` 决定“信息已无增益”，它就不再是纯 Tool，而拥有了一部分 planner 权力。

最终批准的修正不是再增加一层 `RuntimeDecisionPolicy` 或 `WebResearchRuntimePolicy`，而是删除 `control`、`ToolRunState` 和 Web 跨调用规划状态。达到 40 次 Tool Call、单轮超时、取消或协议失败时，由 Runtime 确定性收敛；在这些边界之内，是否 Search、Fetch、重试、更换来源或回答，由模型下一轮输出决定。Web Fetch 继续确定性拒绝 SSRF、私网、非法重定向、超大响应和不支持内容，因为安全与资源隔离不能交给概率模型。URL provenance 改由 Projection 派生，只用于观测和来源归并，不再决定 Fetch 权限。

这一修正接受模型可能重复读取来源或执行效率下降的代价。此类问题先由运行指标和人工检查观测，不再预置隐藏 planner；只有真实数据表明存在安全、成本或平台稳定性风险时，才增加工具无关、不可由模型覆盖的硬边界。

### 12.5 关键取舍

当前运行使用 **40 次**通用 Tool Call 上限、单操作超时和用户取消传播来保证收敛；上游失败会进入结构化错误和脱敏日志。

这里的设计取舍可以概括为：去掉会误伤正常复杂任务的全局时间限制，用单操作超时保证故障隔离，用 40 次 Tool Call 上限保证最终收敛，用无工具缓冲校验保证输出安全。

### 12.6 历史结果与验证

改造后，全球股票分析这类需要多轮 Search/Fetch 的任务可以在超过原总截止时间后继续正常执行，并由模型根据已经取得的材料决定继续调查或生成回答。当前 Runtime 不包含 Web Search/Web Fetch 名称、URL 解析、Web 指标分支或领域 run state；每个 Tool Call 只接收本次执行上下文，不存在跨会话共享的 Web 规划状态。

历史版本曾用自动化测试覆盖 URL/Passage 预算和连续无新增内容；Model-led 迁移删除这些领域控制机制后，验收重点替换为混合 Tool Call 计数、canonical Tool Message、来源 provenance、canonical source 归并、实时/刷新恢复一致性和 Web Fetch `stats` 事实统计。单轮超时、同轮多调用、用户取消、无工具最终回答、DSML 污染重试、失败不持久化以及任意命名工具的通用编排仍然保留验证。这个结果不仅修复了一个超时问题，也证明时间边界、收敛边界、能力边界和投影边界可以各自独立验证。

### 12.7 面试口述版

> 我们做深度联网 Agent 时，最初给整个研究阶段设置了 120 秒硬超时，目的是防止模型无限调用工具。但实际运行复杂任务后发现，多轮搜索和网页读取即使每一步都正常，累计也会超过 120 秒，全局计时器反而会误杀健康任务。直接删除超时也不行，因为还存在重复调用、资源耗尽和工具协议污染。
>
> 我先通过轮次和工具日志确认瓶颈不是某个请求卡死，而是正常操作累计耗时，因此删除了 Agent 总截止时间，保留模型、搜索和抓取各自的单操作超时，并用通用 Tool Call 硬上限（当前 40 次）保证循环一定收敛。结束工具阶段后完全移除工具定义，缓冲并校验最终回答，发现 DSML 或结构化工具调用就丢弃并只重试一次。
>
> 第一版还把 URL、正文预算和早停状态下沉到 Web Research，并用 `forceFinalAnswer` 通知 Runtime。架构复盘确认这隐藏了决策依赖：Tool 仍在替模型决定何时停止。最终实现删除领域 run state 和控制意图，明确模型是唯一语义 planner，Runtime 只守通用执行边界，Tool 只返回结构化结果，来源事实由 Projection 派生。这个演进比单纯强调“Runtime 没有工具名称分支”更彻底，也避免每增加一个工具就增加一套隐形决策系统。

### 12.8 如何验证 Model-led 边界不是“只改了类型”

架构迁移不能只证明 happy path 仍然能跑。删除接口字段以后，旧职责仍可能以其他形式残留：Registry 可能继续提供按名称排除工具的入口，Runtime 可能仍根据某种 Tool 返回值提前结束，前后端也可能各自实现一套不同的来源归并。因此验收要围绕真实事实源和反向用例，而不只是检查类型是否编译通过。

第一组验收验证 Tool Call 的计数与消息闭合。Runtime 计数的是模型声明的 Tool Call，而不是成功执行数或 `tool.started` 事件数；成功、结构化失败、非法参数、未知 Tool 和同一 assistant 响应中的多个调用都要占用额度。第 21 次调用不执行，但仍要补齐 `TOOL_CALL_LIMIT_EXCEEDED` Tool Message，确保模型声明的每个 Tool Call 都有对应结果，随后再进入无工具最终回答。持久化的 `agent.toolCallCount` 是调用次数事实源，不能用只覆盖真实启动执行的 `tool.started` 数量代替。

第二组验收验证双层投影。Execution 保存每次真实发生的 Search/Fetch，不做跨调用去重；Source snapshot 则按 requested/final/normalized URL 或 `contentHash` 归并为一条 canonical source，并聚合 `toolCallIds` 与更高优先级 provenance。测试使用同一事件序列分别驱动 Web 实时状态和 assistant metadata 刷新恢复，再比较二者得到的 SourceView，防止“流式时两张卡片、刷新后只剩一张”之类的语义分叉。

第三组验收验证统计和命名都表达事实而非控制意图。Web Fetch `stats` 只描述本次调用的请求、网络尝试、成功、失败、跳过、Passage 和缓存命中，不决定 Runtime 是否继续。

这套验收可以概括为：用混合失败证明通用调用边界，用 Tool Message 配对证明协议闭合，用实时与恢复对照证明投影一致，用反向断言证明观测读取了正确事实源。这样才能说明 Model-led 不只是接口换名，而是决策权、执行权和观测投影真正完成了职责迁移。

## 13. Connection-Durable Agent Loop

### 13.1 先把表象还原成一致性问题

真实问题最初表现为：用户切换 Session 再切回来后，Tool Activity 与最终正文的展示顺序错了。不能只在前端增加一次排序，因为这个表象同时暴露了多套彼此不一致的“顺序”和“版本”：

1. Event 到达顺序被误当成业务展示顺序；但同一模型响应可能混合 Content 与一个或多个 Tool Call。
2. Snapshot 中的 Projection 与对外 Event sequence 可能不属于同一个逻辑版本。
3. 内存恢复只是最近事件窗口，并不表达“数据库已持久化到哪里、内存从哪里继续”。
4. 客户端可能在 Event 没有成功应用到目标 Session/Message 时就推进 cursor。
5. 旧 Session Detail 或旧 Snapshot 的异步响应可能覆盖更新的 Live Projection。
6. terminal Event 可能先展示，再发现数据库 terminal transaction 失败。
7. cancel、complete、reconciliation 与本地 Executor 之间存在终态竞争。
8. SSE 初始化若先 replay 后注册 subscriber，replay 与 live 之间可能出现丢事件空窗。
9. 前端“新建 Session 后立即提交”还存在 React state 与同步 ref 短暂分叉的独立竞争。

因此根因不是某一个数组 `push` 错了，而是系统没有统一回答三个问题：某个 Event 的传输位置是什么、某个 Block 的业务位置是什么、某个 Snapshot 到底覆盖到哪个版本。

### 13.2 为什么不能让 Run 依附 SSE

早期链路把“执行命令”和“观察结果”合并在一个 `POST chat/stream` 请求里。刷新、路由切换或网络断开会关闭 response，后端很容易把 transport close 误认为用户取消；未完成正文也只存在请求内存，刷新后无法回答这轮任务是否仍在执行。

当前拆成三个独立边界：Create Run 只负责持久化命令并立即返回；Run Executor 只接受 `runId` 并在后台驱动 Runtime；SSE 只订阅 Event Hub。核心不变量是：

```text
SSE close != Run cancel
subscriber count == 0 != Run stop
只有 Cancel API 可以触发用户主动取消
```

这解决的是 Connection Durable：浏览器断线可恢复、切换会话不影响后台生成、刷新能恢复当前结果，并假设 API 进程仍然存活。它不等于服务端进程重启后恢复 Runtime 执行。

### 13.3 方案协商：为什么没有直接上 Event Store 或 Worker

分析初期可以设计成数据库 Event Log、Redis Stream、Worker lease/fencing、Runtime checkpoint resume 和 Tool exactly-once，但用户当前目标只有 Connection Durable。过早引入这些能力会把连接恢复、执行恢复和分布式接管混成一次大重构，增加写放大、运维组件和副作用一致性成本。

最终选择最小充分方案：

```text
PostgreSQL Durable Checkpoint
+ Checkpoint 水位之后的进程内 Event Tail
+ Live SSE
```

数据库不逐 token 保存 Event Log，而是保存完整 Projection、`lastEventSequence` 和 `draftVersion`。内存只保留 `event.seq > checkpointSequence` 的未覆盖尾部；Checkpoint 成功后清理 `event.seq <= committedSequence`，写库期间新产生的 Event 因 sequence 更大而继续留在 Tail。Tail 达软上限时强制 Checkpoint，不能静默淘汰尚未持久化的事件；Checkpoint 持续失败并触及绝对上限时明确使 Run 失败。

因此恢复不是“任意数据库快照 + 最近 500 条事件”，而是具备明确水位关系的：

```text
Checkpoint Projection@N + Event Tail(N, liveSequence] + Live SSE
```

### 13.4 两种顺序：传输顺序不等于业务顺序

实现将顺序拆成两个正交坐标：

```text
eventSequence
  用于传输顺序、SSE cursor、连续性检查、replay 和 Checkpoint 水位

roundSequence + blockSequence
  用于模型轮次和 Content/Tool Call 的稳定业务展示顺序
```

`roundId` 只提供稳定身份，不承担排序。Model Adapter 每次请求创建 Round；Provider 有统一 index 时沿用其顺序，没有统一 index 时按 Block 首次出现分配 `blockSequence`。Conversation Collector 按稳定位置创建或原位更新 Block，禁止按 Event 到达时间直接追加。服务端内部维护 Ordered Rounds，当前 UI 继续消费按 `roundSequence + blockSequence` 确定性展平的 `blocks[]`，因此不用一次性重写前端展示结构。

同一 Round 可以同时包含 Content 与 Tool Call。普通 Tool Round 的 Content 首字立即交付，不为了排序整轮缓冲；Round 结束后才确认语义：存在 Tool Call 时 Content 是工具前言，不存在 Tool Call 时 Content 是最终正文。多个 Tool Call 按 Provider 顺序稳定声明，并继续串行执行。只有强制无工具最终回答阶段仍整轮缓冲并检查协议污染。

### 13.5 Event、Projection 与 Checkpoint 的版本不变量

所有用户可见变化必须经过统一 Event commit：先分配 `eventSequence`，再构造 Event、应用同版本 Projection frame、更新 Live sequence、写入 Tail并广播。禁止先用独立 `onProjection` 修改 Snapshot、之后再发布 Event，因为那会制造“Snapshot 已经包含变化，但 sequence 还没前进”或相反的撕裂版本。

Active Run 同时维护：

```text
liveProjection / liveSequence
durableCheckpoint { projection, sequence, draftVersion }
tailEvents / tailBytes
serialized checkpoint promise / checkpointRequested
```

Checkpoint 捕获不可变 Projection 和精确 sequence，同一 Run 串行写库。Repository 只接受 `sequence/draftVersion` 单调前进的版本，旧写入不能覆盖新状态。这样实时流、`Checkpoint + Tail replay` 与 Latest Live Snapshot 对同一 sequence 都会得到相同的 `blocks[]`。

terminal 的要求更严格：先在内存提交 terminal Event 与 Projection，再用该精确 sequence 执行数据库 terminal CAS/checkpoint，成功后才广播 terminal Event 并关闭订阅；若数据库失败，则回滚尚未广播的 terminal Event 和 Live Snapshot，客户端不能先看到一个无法持久化的成功状态。

### 13.6 Replay、cursor 与客户端防旧写

订阅初始化必须在同一同步临界区内注册 subscriber、捕获 Live sequence 并准备恢复数据，避免 replay 和 live Event 之间的空窗。cursor 被 Tail 连续覆盖时精确 replay `seq > cursor`；cursor 缺失、过旧或存在 gap 时发送 Latest Live Snapshot，再继续 Live SSE。Active Run 已不在内存时只返回 PostgreSQL Durable Snapshot 并结束，不假装恢复执行。

客户端遵守四条规则：

- Snapshot 完整替换对应 Run Projection，但低于当前 cursor 的 Snapshot、Session Detail 和异步 HTTP 返回不得覆盖新状态。
- Event 只有满足 `seq === cursor + 1` 才能应用；重复 Event 忽略，gap 触发 Snapshot 恢复。
- 只有找到目标 Session/Message 且 Event 成功应用后才推进 cursor。
- Session 切换只改变选中视图，不取消后台 observer；Block 按稳定业务坐标插入或原位更新。

前端真实测试还发现了另一个竞争：点击“新建 Session”后立即发送时，旧 render Effect 可能把旧 sessionId 写回 `selectedSessionIdRef`。修复方式不是延迟提交，而是用一个同步 setter 同时更新 React state 和 ref，使命令目标在同一个浏览器任务内保持一致。

### 13.7 幂等、取消和终态 CAS

- Create Run 在事务中创建 user message、空 assistant draft 和 queued Run；`(sessionId, idempotencyKey)` 唯一，同 key 同 payload返回原 Run，不同 payload 返回 `IDEMPOTENCY_CONFLICT`。
- PostgreSQL partial unique index 保证每个 Session 最多一个 `queued/running/cancel_requested` Run；删除 active Session 返回 `SESSION_BUSY`。
- 状态仅允许 `queued -> cancelled`、`running -> cancel_requested`、`running -> completed/failed`、`cancel_requested -> cancelled/failed`，任何 terminal 状态都不能被覆盖。
- queued Run 取消直接进入 `cancelled`；running Run 先持久化 `cancel_requested` 再 Abort 本地句柄。
- reconciliation 通过 owner/status 条件隔离，不终止当前实例仍持有的执行；cancel 与 complete 竞争最终只能有一个合法 terminal 状态。

### 13.8 服务重启为什么不自动续跑

当前是单 API executor 实例，没有 Worker lease、Provider cursor、Tool 副作用幂等和 checkpoint-compatible Runtime。贸然自动重放可能重复调用工具或产生重复副作用。因此每个实例保存 `ownerInstanceId/heartbeat/version`，启动和定时 reconciliation 把遗留 active Run 收敛为 `failed + RUN_INTERRUPTED`，保留已有 draft、Activity 和 Sources，但不伪装成可继续执行。

等进入 Worker 阶段，再独立设计 lease/fencing、Runtime checkpoint、Tool exactly-once 或幂等键以及进程接管。本阶段不引入数据库 Event Log、Redis、Kafka 或 Temporal，是范围控制而不是能力遗漏。

### 13.9 如何验证时序问题真的解决了

验证分三层：

1. Unit 覆盖 Adapter/Runtime 的混合 Content + Tool Call、多 Tool Call、首字即时交付和多 Round 顺序；覆盖 Projection 原位更新、EventHub replay、Checkpoint 并发清理与 Web reducer cursor 规则。
2. Integration 覆盖 Repository 单调写、状态 CAS、terminal transaction、Create/Cancel API 和数据库恢复。
3. 真实浏览器黑盒覆盖真实模型与工具调用、Session 切换、离线重连、刷新、并行 Session、取消、双击提交、移动端和三轮上下文恢复。

只验证静态开发 Preview 不能证明真实 Agent Loop 的时序。仓库级 Playwright E2E 已移除；时序与 HITL 依赖 unit/integration 加有头 **`agent-browser`** 黑盒。真实浏览器测试不仅确认了 `Round 前言 -> tools -> 下一轮正文 -> final` 的 DOM 顺序，还发现了“新建 Session 后立即发送”的 state/ref 竞争。确定性 reducer 测试负责穷举协议边界，真实黑盒测试负责跨网络、React 调度和实际 Provider 行为组合出来的问题，两者不能互相替代。

### 13.10 面试口述版

> 我最初看到的是切换会话后 Tool Activity 和最终回答错位，但没有把它当成单纯前端排序 bug。我先区分传输顺序和业务顺序：`eventSequence` 负责 cursor、replay 和 checkpoint 水位，`roundSequence + blockSequence` 负责模型轮次内 Content 与 Tool Call 的稳定位置；同时建立 Event、Projection 和 Checkpoint 必须属于同一版本的不变量。
>
> 方案讨论时我刻意收窄目标。当前只需要浏览器断线、切会话和刷新恢复，并假设 API 进程存活，所以没有引入 Redis、数据库 Event Store 或进程续跑，而是使用 PostgreSQL Checkpoint + checkpoint 后内存 Event Tail + Live SSE。普通 Tool Round 的 Content 仍即时流式输出，Round 完成后再判断它是工具前言还是最终正文，不牺牲首字速度。
>
> 最后我用 Unit、Integration 和真实浏览器三层验证。真实浏览器在时序主链之外又发现 React state/ref 的立即提交竞争，进一步证明可恢复系统不能只测 reducer，也必须用真实连接、真实会话切换和真实模型工具循环做黑盒验证。

## 14. Context Engineering 与应用层注意力保持

### 14.1 为什么 Context Engineering 不只是截断历史消息

Agent Context 同时包含 System Prompt、用户与 assistant 历史、assistant Tool Calls、Tool Results、Tool Definitions 和最终回答空间。简单按消息条数或字符数截断会产生三个问题：Token 与字符不是固定比例；Tool Call 和 Tool Result 可能被拆散，破坏供应商协议；输入塞满窗口后没有空间生成最终回答。

当前实现把**编译**放在 Agent Loop 的每个 Model Round 之前，把**同轮 Tool Result 预算**放在 Tool Batch 提交之后、写入 transcript 之前。两条路径共用 DeepSeek V3 本地 tokenizer，但解决的问题不同：

```text
【每轮 compileRound】
canonical transcript + tool definitions
  -> MCP instructions 片段（C4-B）
  -> Skills：显式 `<skills_context>` 或精简 `<skill_catalog>`（C6）
  -> Memories：Retriever 命中后 `<user_memory>` + disclaimer（C7）
  -> 注入 Session/Run 已有 compaction summary
  -> 默认保留最近 2 个封闭 Tool Unit，更早 Tool Result 收成 fileId 指针
  -> tokenizer 估算输入
  -> estimatedInput >= compactionTriggerTokens 时压缩封闭历史前缀
  -> 仍超 prompt budget 时把全部更早 Tool Result 收成指针（文件附件消息不参与静默丢弃）
  -> 仍超限则 CONTEXT_BUDGET_EXCEEDED / FILE_CONTEXT_TOO_LARGE
  -> compiled messages 发送给模型
  -> Runtime 将编译期指针写回 live messages（applyCollapsedToolPointers）

【同轮 trimToolResults】
Tool 返回完整 canonical 结果
  -> Runtime 按 toolCallId 顺序收集候选
  -> 在已编译 messages + 当前 assistant(tool_calls) 上分配本轮 Tool Result 预算
  -> 超限：head-tail 预览 + 全文外置为 File（origin=tool_result）+ fileId 说明
  -> search_file / read_file_lines 超限时不静默外置，返回结构化 FILE_CONTEXT 错误
  -> 落库的 tool message 已是进入下一轮的最终形态
```

DeepSeek 官方 Profile 当前写入 `model-catalog.ts`（`verified=true` 后才启用上述逻辑）：

```text
contextWindowTokens = 1_000_000
maxOutputTokens     = 384_000        // 仅用于 prompt budget 扣减，不等于 Runtime 默认请求 max_tokens
compactionTriggerTokens = 40_000     // 远早于“顶满 1M 才压缩”，长 Run 更早进入摘要
toolResultMaxTokens = 8_000          // 单条 Tool Result 进入模型的硬上限
toolResultsRoundBudgetTokens = 16_000 // 同一 Tool Batch 内多条结果共享的本轮池
```

Prompt Budget 使用：

```text
contextWindowTokens
- maxOutputTokens
- max(4096, contextWindowTokens * 5%)
```

这使“最大输入”不再等同于“模型窗口”，为输出和 tokenizer/provider 差异保留了硬空间。Runtime 实际请求的 `max_output_tokens`（工具轮/最终回答约 32k）与 Profile 里的 `maxOutputTokens` 是两层概念：前者是单次生成预算，后者是编译期必须为输出预留的窗口份额。

### 14.2 为什么 Tool Result 在 Context Engineering 层处理，而不是在 Tool 里截断

Tool Module 应返回完整 canonical 结果，不应该知道当前模型窗口、历史占用或同轮其他工具结果。Runtime 只负责调用顺序和 `assistant(toolCalls)` 与 `tool(result)` 的协议配对；进入模型前的计量、裁剪、外置和指针化都在 Context Engineering。

职责边界是：

```text
Tool Module          负责能力执行和完整结果
Agent Runtime        负责调用顺序、协议配对、指针写回 live transcript
Context Engineering  负责 compileRound 与 trimToolResults
Model Adapter        负责供应商请求编码
Files (C1)           负责 tool_result 外置文件的持久化与 Session 归属
```

**同轮裁剪（trimToolResults）**：在 Tool Batch 刚结束、结果尚未进入 durable transcript 时执行。多个候选结果按 `toolResultsRoundBudgetTokens / N` 均分份额，再与 `toolResultMaxTokens` 取 min；某条未用完的份额可以回流给后续条目。普通 Web/Search 类结果超限时：优先 COS 落盘 + 模型上下文只保留 head-tail 预览和 `[Tool Result truncated: ... fileId=...]` 说明；落盘失败则 fail-open，保留原文 inline，避免无声丢证据。

**历史折叠（collapseOldToolResults）**：在 `compileRound` 中执行。按封闭 Tool Unit 分组，默认保留最近 2 个单元完整 inline；更早单元把 tool message 替换为 `[Tool Result stored: ... fileId=...]`，并提示用已有 `search_file` / `read_file_lines` 按需回读。这与 C1 用户附件、`create_file` 交付物是不同语义：`FileOrigin.tool_result` 只表示“上下文外置的工具输出”，不是 Artifact/Report。

Runtime 必须先保存 `assistant(toolCalls)`，再按相同声明顺序保存每个 `tool(result)`。Context Engineering 可以缩短 Tool Result 内容或换成指针，但不能重排、删除配对关系或把 Tool Result 变成普通 assistant 文本。`search_file` / `read_file_lines` 的结果是模型主动索取的有限窗口，若仍超预算，必须显式失败并提示缩小范围，不能偷偷外置后再让模型误以为已读完全文。

### 14.3 历史压缩为什么只处理封闭前缀

**要解决的问题**：长 Run 里 messages 条数与 Tool 协议单元不对齐——一条 assistant 可能带多个 Tool Call，后面跟多条 `tool` message；若 compaction 只按“保留最近 N 条 message”切分，可能从 Tool Batch 中间截断，产生 orphan tool，进而触发 §3.5 的供应商 400 或 integrity 失败。

**解决方式**：引入 **transcript unit**（封闭 Tool Unit + 普通 user/assistant 消息）作为切分坐标。压缩时在 unit 边界上移动前缀，只把尚未被 Session `compaction summary` 覆盖的封闭前缀交给摘要模型；Run 内存维护 `summary + coveredMessageCount + coveredUnitCount + version + tokenCount`，成功终态写入 Session。C4-B 起 MCP Server 的 **instructions** 经格式化后注入 CE 编译（独立片段），与 User/System 分离，避免把运维说明散落到 Tool Result。

`compactionTriggerTokens=40_000` 的含义是：在 1M 窗口模型上，不必等到输入接近满窗才做第一次摘要；多轮 Search/Fetch / MCP 大结果后 prompt 与 tokenizer 成本会先膨胀，提前触发 compaction 可以把“注意力稀释”和本地计量开销都压住。压缩可能在一个长 Agent Loop 中触发多次；每次只总结上次覆盖位置之后的新封闭前缀，并把旧摘要一并提供给摘要模型。

若 compaction 摘要批次失败，不会推进 `coveredMessageCount` / `coveredUnitCount`；必要时 rollback 本次切分，Run 仍可使用上一轮有效摘要，并以 **`MODEL_TRANSCRIPT_INTEGRITY_ERROR`** 等路径拒绝继续发送损坏 transcript，而不是让流式请求在供应商侧硬失败。

### 14.4 指针写回：避免每轮重复外置

`compileRound` 每次都会基于**当前** live messages 重新编译，若历史 Tool Result 仍以全文留在 transcript 中，长 Run 会对同一段内容反复尝试 spill、反复落盘、fileId 漂移。因此在编译成功后，Runtime 调用 `applyCollapsedToolPointers(live, compiled.messages)`：凡编译结果里已是 `[Tool Result stored:` 的 tool message，按 `toolCallId` 写回 Run 内存中的 messages 数组。

这样下一轮 compile 看到的是指针而不是原文，外置文件只创建一次，模型仍可通过 C1 工具按 fileId 拉取中间段落。这与 UI/Workbench 展示无关，纯粹是 Agent Loop 内的上下文一致性优化。

### 14.5 与长 reasoning 流式性能的关系（边界说明）

Context Engineering 解决的是**进入模型的 prompt 体积与结构**；长 reasoning 模式下用户感知的“吐字变慢”，还可能来自 Durable Run 对 `reasoning.delta` 的 Checkpoint 策略。当前 Executor 对 `message.delta` 与 `reasoning.delta` 同等对待：语义边界（Tool 生命周期等）立即 flush，纯文本/推理增量按 **≥1s 或累计 ≥1KB** 批量落库，避免每个 token 触发一次 PostgreSQL 写。两者叠加才是长 Run 体验优化的完整图景，面试时应分开讲清职责。

### 14.6 面试口述版

> 我把 Context Engineering 放在每个 Model Round 之前，并在每个 Tool Batch 之后做同轮结果预算。Tool 只返回完整结果；Context 层用 DeepSeek V3 tokenizer 统一计量，在 verified Profile 下用 40k trigger 提前做历史 compaction，用 8k/16k 控制单条和同轮 Tool Result。压缩和折叠都按 transcript unit 切，避免 orphan tool；MCP instructions 作为独立片段注入 compile。超大 Web/Fetch 结果不是简单删中间，而是 head-tail 预览 + 全文外置到 `tool_result` 文件，上下文里留可恢复的 fileId，并复用已有 `search_file` / `read_file_lines` 按需读回。更早的历史 Tool Unit 在 compile 时收成指针，Runtime 再把指针写回 live messages，避免每轮重复 spill。文件工具结果和用户附件不能静默丢弃，超预算就明确报错。压缩状态在 Run 内存即时生效，成功终态才写入 Session。

## 15. K3 Runtime Lifecycle 与 HITL

### 15.1 为什么暂停不能由 SSE 消费者决定

Pause 的安全性取决于 Runtime 是否已经提交了一个完整、可继续的事实单元，而不是某一条正在传输的 UI 事件。当前 Runtime 以强类型生命周期边界协调控制：`before_model_request`、`model_round_classified`、`tool_dispatch_ready`、`tool_batch_committed`、`final_answer` 和 `terminal`。Pause Hook 只在下一轮模型请求前或完整 Tool Batch 提交后等待；Tool Batch 中间不暂停，最终回答阶段也不暂停。

这解决了早期“在异步事件流里找一个看起来安全的时机停止”的问题。Runtime 是唯一推进 Loop 的主体，SSE、Projection 和 React 只观察状态。Resume 只唤醒原来的 Promise，不创建新的 Executor、不重放模型轮次，也不重复执行已经完成的工具。

### 15.2 K3.2 Clarification 如何避免重复调用

模型输出结构化 clarification request 后，Runtime 在 `model_round_classified` 创建唯一的进程内 Interrupt 并等待。用户通过统一 command API 的 `respond` 提交答案；答案作为 `clarification_response` 业务事实进入同一个 Runtime 的下一轮 Context。上一轮模型请求只执行一次，request/response 两条事实通过同一个 `interruptId` 关联。

这个设计区分了三种东西：模型提出的请求、用户回答的语义事实和 Runtime 的等待控制。澄清不是 Tool Call，也不伪装成 Tool Result；服务重启、刷新或多实例切换后的等待恢复不在本阶段承诺范围内。

### 15.3 Tool Approval 的批次屏障

Tool Approval 的关键不只是加一个确认按钮，而是保证审批前没有副作用。Runtime 先完成不可变 Dispatch Plan 和参数 hash，再在 `tool_dispatch_ready` 创建批量 approval Interrupt；等待期间不发送 `tool.started`，也不执行 Tool。审批通过后恢复原 Dispatch Plan，按声明顺序执行；拒绝则为原 `toolCallId` 生成 synthetic canonical Tool Result，继续保持 `assistant(tool_calls)` 与所有 Tool Messages 闭合。

每个 Tool Result 还保留独立控制事实：`approved_by_user`、`rejected_by_user` 或 `rejected_by_policy`。这些审计字段写入现有 Transcript metadata，但 Provider Adapter 会在请求编码时过滤它们，避免把内部控制实现泄露给模型供应商。这样既保留审计语义，又不改变供应商标准 Tool Message 协议。

### 15.4 面试口述版

> 我把 Pause、Clarification 和 Tool Approval 都挂到 Runtime 生命周期边界，而不是让前端或 SSE 事件猜测什么时候安全。Runtime 在明确提交的事实边界上串行仲裁控制：Tool 批次必须全部闭合后才允许暂停，审批必须在 Tool Dispatch 前完成，Resume 只唤醒同一个执行 Promise。
>
> Clarification 解决的是模型缺少任务语义，回答会作为新的 user 事实进入下一轮；Tool Approval 解决的是副作用授权，审批前零个 Tool 执行，reject 通过匹配原 toolCallId 的 synthetic Tool Result 保持上下文协议闭合。控制等待只存在进程内，但用户回答、审批决定和控制结果属于业务事实，会写入 Transcript 并可审计。

### 15.5 验证方式

- Runtime unit：边界顺序、Pause/Resume 竞态、Interrupt 单 pending、clarification interruptId、审批 approve/reject/direct reject 和 Tool Transcript 闭合。
- Repository/protocol：Interrupt pending/resolved/cancelled 状态、Transcript metadata、Provider 不泄露内部控制字段。
- 真实有头 `agent-browser`：approve、reject、clarification 三条模型路径；审批前无 Tool Activity，恢复后不重复模型或工具，最终 Run 为 completed。
- 最终验证：`pnpm check`、`pnpm test:integration`、`git diff --check`；Workbench 回归用 agent-browser 手工/E2E。

## 16. K4 Agent Task Semantics：Plan and Execute

### 问：还没做 K4 时，Agent 存在什么问题？

答：K4 之前已经有 Model-led Function Calling，但只有“模型决定调用哪个 Business Tool，Runtime 执行并继续循环”的能力。复杂任务的规划没有结构化表示：用户看不到总步骤和当前进度，模型的计划只能隐藏在自然语言或工具调用顺序里；刷新或重连后，前端也无法从 Run Snapshot 恢复计划。更重要的是，如果直接把计划实现成普通工具，它会错误地进入审批、配额和普通 Tool Activity。

### 问：K4 是怎么解决这个问题的？

答：K4 引入 Codex 风格的 `update_plan` 内置控制工具。模型自主判断任务是否需要计划，简单任务直接回答，复杂任务提交完整 `PlanSnapshot`。Runtime 通过独立 `PlanHandler` 做 JSON、Schema、步骤数、文本长度、JSON 大小和单个 `in_progress` 校验；合法快照替换当前计划并发布 `plan.updated`，非法参数只返回 Tool Result，让模型继续修正。计划和普通工具仍属于同一个 Agent Loop，并按模型原始顺序处理。

### 问：为什么 `update_plan` 不是普通 Business Tool？

答：它没有外部副作用，不应该请求用户审批，也不应该占用 Business Tool 配额或生成普通工具卡片。它只更新 Runtime 的控制语义和用户可见进度，因此定义放在 `builtin-tool-definitions.ts`，执行分流放在 Runtime，校验放在 `PlanHandler`，而不是注册到 `ToolRegistryService`。

### 问：一次 `update_plan` 调用的完整链路是什么？

答：模型返回 Tool Call 后，`AgentRuntimeService` 按名称分流到 `PlanHandler.handle(call.arguments)`。校验成功后 Runtime 替换 `currentPlan`，发出 `plan.updated`，再生成 `{ status: "updated" }` Tool Result，并继续处理同一批其他调用。Tool Result 写入下一轮 Context，同时只保留最新的只读 Plan Context。ChatService、RunExecutor 和 EventHub 将事件投影到 SSE、Snapshot 和 assistant metadata，Web 再渲染输入框上方的“第 N / M 步”浮标。

### 问：计划完成会不会决定 Run 是否完成？

答：不会。Run 完成仍由普通 Agent Loop 是否生成最终 assistant 文本决定。计划只是进度投影；模型可以在最后一次工具调用后直接回答。只有当计划全部 `completed`、被清除或 Run 进入 completed/failed/cancelled 时，前端浮标隐藏。

### 问：为什么每次提交完整计划，而不是只提交一步变化？

答：完整快照替换更容易保证一致性，不需要 Plan ID、版本 CAS 或增量合并。服务端只保存最新一份计划，EventHub、Checkpoint、SSE 重放和刷新恢复都消费同一个快照。`plan: []` 表示清除计划，未知字段不会进入计划投影。

### 问：Prompt 在 K4 中做了什么，为什么不在应用层强制创建计划？

答：Prompt 只提供 Codex 风格的使用建议：简单任务直接回答；复杂、多步骤或需要多次工具调用时可以使用 `update_plan`；计划保持简洁并在完成后标记 `completed`。应用层不根据关键词或正则强制创建计划，因为是否规划属于模型对任务复杂度的判断；应用层只负责工具协议、校验、事件、持久化和展示。

### 问：K4 的实现边界是什么？

答：K4 是轻量的任务语义和进度投影，不是强一致任务编排器。当前不实现 Goal/Observation 自动评估、no-progress 检测、计划历史版本、服务重启后 Runtime 自动续跑、多实例 Worker lease 或 Tool exactly-once。真实模型验证表明复杂任务能自主规划，简单任务不会强制规划，但不承诺每个复杂任务 100% 调用 `update_plan`。

### 16.1 面试口述版

> K4 之前，我们有能调用工具的 Agent Loop，但没有结构化任务计划，用户看不到复杂任务的进度，刷新后也无法恢复计划状态。K4 把 `update_plan` 做成不带副作用的内置控制工具：模型自主决定是否规划，Runtime 用独立 Handler 校验完整快照，成功后发布 `plan.updated`，同步到 Snapshot、SSE 和 assistant metadata，Web 在输入框上方展示当前步骤。它不进入普通工具审批、不占配额，也不决定 Run 何时完成；最终回答仍由普通 Agent Loop 生成。

## 17. C1 File & Multimodal Foundation

### 问：C1 解决了 Agent 的什么问题？

答：C1 把 Agent 的输入从纯文本扩展为可恢复的文件和图片材料。用户可以在 Composer 中选择、拖拽或粘贴图片与文件，服务端完成类型、大小、魔数和内容解析校验，文件进入明确的 `uploading -> processing -> ready | failed | rejected` 生命周期；发送后附件与正式 user message 建立不可变关联，刷新或重新打开 Session 仍能恢复附件元数据和处理状态。

### 问：为什么文件正文不直接放进 Message 或数据库？

答：二进制文件和长正文不适合作为消息正文，也不应该让每次对话都默认消耗完整 Context。C1 使用 `FileStorage` 抽象隔离本地存储与腾讯云 COS：原始文件和规范化正文保存在对象存储，数据库只保存 `fileId`、原始文件名、MIME、大小、哈希、解析器版本、状态、对象引用和 Session 归属。消息只绑定附件身份，模型需要内容时再通过受限文件工具读取。

这个边界同时解决了三个问题：文件事实不依赖浏览器内存，签名 URL 不会被持久化或写入普通日志，文件内容也不会在每轮 Context 中无界复制。生产模型请求使用短期签名地址或受控的文件内容适配；业务层不直接依赖 COS SDK，便于本地测试和后续替换存储实现。

### 问：C1 的文件处理链路是怎样的？

答：上传链路按以下顺序执行：

```text
Web Composer
  -> API 上传与 Session 归属校验
  -> MIME / 魔数 / 大小 / 图片解码校验
  -> FileStorage 保存原始对象
  -> FileProcessingService 异步解析
       |- 图片：生成预览并保留视觉输入元数据
       `- 文本/数据/文档：生成规范化正文、行数/页数等定位信息
  -> ready 文件绑定 user message
  -> Run Context 注入 file_ref
  -> 模型按需调用 search_file / read_file_lines
```

当前 C1 覆盖图片、TXT、Markdown、CSV、JSON、PDF 以及现代 DOCX/XLSX。文件处理失败、超限或不支持时进入明确状态，不能把未处理文件静默当作已读材料，也不能上传前静默截断用户内容。

### 问：为什么要增加 `search_file` 和 `read_file_lines`，而不是直接全文注入？

答：全文注入会把文件大小直接转化为每轮 Context 成本，并且在多个附件、长日志或 PDF 场景下很快挤压模型输出空间。C1 让模型先看到带身份和元数据的 `file_ref`，需要内容时使用两个有界工具：`search_file` 做普通关键词搜索并返回少量上下文，`read_file_lines` 读取有限行范围。结果带文件名、`fileId` 和行号/页码范围，并校验 Session 归属、文件 `ready` 状态和单次结果预算。

这不是向量检索系统：C1 不实现预分块、`FileChunk`、Embedding、自动摘要或复杂 JSONPath。这样可以先获得可解释、可定位、可测试的文件问答闭环，再根据真实数据规模决定是否建设更重的索引能力。

### 问：图片输入和普通文件输入为什么不能完全走同一条模型路径？

答：它们共享上传、权限、生命周期和对象存储，但模型消费语义不同。图片在 Context 编译时需要转换为 user message 中的 image block，并根据模型能力生成短期签名 URL；文本类文件只提供 `file_ref`，正文由 `search_file`/`read_file_lines` 的有限结果进入后续轮次。Model Adapter 负责把 canonical 文件/图片输入转换成供应商请求格式，Runtime 不直接依赖 `reasoning_content`、COS 字段或某个供应商的图片协议。

C1-A 支持最多四个有序附件，并保留图片 detail、尺寸和模型能力校验边界。不能把“支持图片上传”误写成“所有模型都支持视觉输入”；不支持视觉的模型必须返回明确能力错误，而不是发送一个模型无法理解的图片 block。

### 问：Composer 的图片粘贴和长文本粘贴如何避免互相干扰？

答：粘贴处理有固定优先级：先检查剪贴板中的图片文件；存在图片时复用既有图片上传链路；没有图片时再读取 `text/plain`，超过前端阈值的长文本才阻止默认粘贴并生成 `pasted-text.txt` 附件。短文本仍保持浏览器默认行为，图片、文件选择、拖拽和自动生成的 TXT 都进入同一个附件状态机。

长度判断使用 Unicode code points，而不是 UTF-16 code units，避免中文、emoji 或组合字符导致阈值误判。自动生成的 TXT 保留原始换行、代码和 JSON 文本，不在上传前改写或截断；附件数量、文件大小和解析上限仍由服务端统一强制。

### 问：C1 实际遇到过哪些难点？

答：主要有四类：

- 早期图片链路只覆盖单图，扩展多附件后必须保持用户选择顺序、旧 `attachmentId` 请求兼容和 Tool/Transcript 不写入签名 URL。
- 文件正文从数据库主存储迁移到 COS 后，ready 文件的历史数据需要重建规范化正文；COS 读取失败不能伪造成功，必须保留稳定失败状态并支持重试。
- Composer 同时处理图片粘贴、普通文本粘贴、长文本外置和上传失败，处理顺序错误会导致短文本被吞掉或图片被当成文本；因此把分流规则和回归测试固定在输入入口。
- Office、PDF、TXT 等附件的预览不能与模型上下文混为一谈。预览是用户界面能力，模型消费是 Context/Tool 能力，两者都只引用文件身份，不能把渲染后的 HTML 或预览组件结构发送给模型。

### 问：C1 如何验证已经完成？

答：验证不是只看上传接口返回 200，而是覆盖完整纵向链路：Protocol schema、API 文件服务和工具单测，文件解析和 COS 重建/失败重试测试，Web Composer/Conversation 附件预览与粘贴回归，数据库集成，真实浏览器中的多附件、失败重试、取消、预览、发送、刷新恢复和 Session 删除清理。代码历史中 `7f5a747` 标记 C1 文件与多模态基础完成，之后 `c2524b4` 补齐现代 Office 解析，`bec0e76` 补齐 Composer 预览、附件交互和长文本粘贴；因此当前记录口径是 C1 整体已完成，而不是只完成图片 MVP。

### 17.1 C1 面试口述版

> C1 的核心不是做一个上传按钮，而是把文件作为 Agent 的一种可恢复输入事实。上传后先做安全校验和异步解析，原始文件与规范化正文放在 COS，数据库只保存元数据、状态、哈希、解析器版本和对象引用；消息只绑定 `fileId`。图片走 Model Adapter 的视觉输入路径，文本文件通过 `file_ref` 进入 Context，再由模型按需调用 `search_file` 和 `read_file_lines` 获取有限、可定位的材料。Composer 还处理了多附件顺序、失败重试、取消、预览、图片优先粘贴和长文本外置为 TXT。这样既支持真实文件问答，又不会把长文件全文默认塞进每轮模型上下文。

## 18. C2 Artifact & Report Generation

> 详细契约与阶段边界见 [31-c2-artifact-and-report-generation.md](./31-c2-artifact-and-report-generation.md)。面试口径以当前代码为准：C2-A/B/C 与 C2-D 线性版本能力已落地；专用 Report Workbench、逐主张 Citation Validator 和在线编辑器仍不在范围内。

### 问：C2 相对 C1 解决什么问题？

答：C1 是“用户提供文件，Agent 按需读取”；C2 是“Agent 生成文件，用户消费”。Conversation 只承担过程说明和简短结论，完整交付物通过 `create_file` 或 `create_report` 变成可预览、可下载、可随 Session 恢复的 Artifact，而不是把长 Markdown 或二进制正文重复塞进聊天流和每轮模型上下文。

```text
C1：user_uploaded / tool_result File -> 模型按需 search_file / read_file_lines
C2：agent_generated File + Artifact (+ Report) -> 用户 Workbench 预览/下载/迭代
```

### 问：File 和 Artifact 为什么分层？

答：`File` 统一负责 COS 对象、规范化正文、预览、下载和 `read_file_lines` 读取；`Artifact` 只表达“这份 File 是本次 Agent 生成交付物”的业务关系，保存 `sessionId`、`runId`、`toolCallId` 和（C2-D 起）系列/版本字段，不重复存正文或 storage key。模型和读取工具只认 `fileId`；UI 和 API 交付投影使用 `artifactId`。用户上传的文件不会自动变成 Artifact，只有 `create_file` / `create_report`（及 Sandbox Collect 等受控导入）才建立交付关系。

### 问：C2-A `create_file` 的核心链路是什么？

答：模型提供受控文件名和内容（或 XLSX 的 `sheets/rows`），服务端推导 MIME、渲染/保存、创建 `agent_generated` File，再在事务中创建 `ArtifactSeries`（v1）或追加版本，最后返回 `artifact` + `file` 引用。工具不能指定路径、object key 或覆盖用户文件；同一 `runId + toolCallId` 重放返回同一结果，不重复落盘。Conversation 展示工具活动与 Artifact 卡片，Workbench 提供预览和下载；刷新后从 assistant metadata 中的 `artifact` block 恢复。

首版文本格式（TXT/Markdown/JSON）走 UTF-8 直写；C2-C 在同一工具上扩展 HTML/PDF/DOCX（**默认** Markdown 源）和 XLSX（结构化 rows），由 `renderGeneratedFile` 在内存渲染后再走既有 FilesService 存储链路。**2026-09-29 起** `.html` 可选 **`contentMode: 'html'`**：`content` 为完整 HTML 文档，服务端校验后直写 `original`（允许 inline script/style，拒绝外链 script/stylesheet 与 iframe/embed），规范化正文为去标签文本摘要；复杂落地页与 C5-B iframe 预览同链，不必再依赖 bash Collect。

### 问：`create_file` 和 `create_report` 如何分工？

答：不由文件名或长度推断，而由模型显式选择工具：

| 工具 | 适用场景 | 持久化 |
| --- | --- | --- |
| `create_file` | 普通生成文件、数据表、多格式交付物 | File + Artifact（+ Series 版本） |
| `create_report` | 用户意图为正式、可独立阅读/保存的调研、分析、方案类 Markdown 报告 | 在上述基础上增加 `Report` 行与 `ReportRef` |

`create_report` 输入为 `title`、`summary`、`.md` 文件名、完整 Markdown 正文，以及可选的 `sourceIds`（网页来源 ID）和 `fileIds`（本会话材料文件）。协议当前限制报告正文最多 16,000 个 Unicode 字符（与工具轮输出预算对齐）；`create_file` 文档类内容仍按生成文件上限（40,000 code points）校验。工具成功后，最终聊天回复只概括结论并提示打开报告，不在 assistant 正文重复全文。

Runtime 对两类工具的 SSE/快照/日志使用 `publicToolInput`：只暴露标题、文件名、字符/字节计数和引用 ID 摘要，不把完整 `content` 或 Sheet 数据写入 Event Tail，避免巨型 tool-call JSON 撑爆投影、Checkpoint 和后续 Context。

### 问：C2-B 报告与来源/material 如何关联？

答：`Report` 表保存 `artifactId`、`runId`、标题、摘要、`sourceIds`、`fileIds` 和状态，不重复存 Markdown 正文。`sourceIds` 由模型声明，当前不以“本 Run 是否成功 Fetch 该 URL”阻断创建；`fileIds` 必须指向当前 Session 内 `ready` 的文件，未知/越权/未就绪会直接使工具失败。同一 Run 可用不同 `toolCallId` 创建多份独立报告。UI 把报告当作 Markdown Artifact 展示；专用 Report Tab、Session 恢复中的 `reportId` 投影和跨 File/Artifact/Report 强事务仍明确延期。

### 问：C2-C 多格式输出如何避免“伪 PDF/伪 DOCX”？

答：模型仍只调用一个 `create_file`，格式完全由 `fileName` 扩展名决定：HTML/PDF/DOCX 的 `content` 必须是 Markdown 源，XLSX 必须使用 `sheets/rows`，禁止 Base64、原始 HTML/XML 或路径。服务端 `renderGeneratedFile` 完成 remark/rehype HTML、Playwright PDF、`docx` 包 DOCX、`exceljs` XLSX，再保存 **original**（真实下载格式）和 **normalized**（供 `search_file`/`read_file_lines` 的文本）。渲染失败、取消或超时时不投影成功卡片，不静默降级成另一种格式；工具超时预算已提高到适合文档渲染的 30 秒量级。

### 问：C2-D 版本语义是什么？和 Git 有何不同？

答：C2-D 为同一逻辑产物引入 `ArtifactSeries` 和单调递增的 `versionNumber`，每次修改或恢复都创建**新的** File 和 Artifact，旧版本不可变、可预览下载。用户从 Workbench 发起“基于此版本修改”时，Run metadata 携带 `artifactVersionContext`（`seriesId`、`baseArtifactId`、`expectedCurrentArtifactId`）；模型仍只调用 `create_file` 写出完整新文件，服务端在事务里校验 current 指针、分配下一版本号（`operation=revise`），并用 `UPDATE ... WHERE currentArtifactId = expected` 做乐观并发；冲突返回可重试的版本冲突错误，不静默覆盖。

“恢复”不是把指针指回旧版本，而是复制旧版本内容生成新的 File/Artifact（`operation=restore`，`sourceArtifactId` 指向被恢复版本），历史 v1…vN 全部保留。首版不做分支/合并、在线编辑、局部 patch 或 PDF/DOCX 二进制 diff。

### 问：C2 与 Context Engineering / 输出预算如何配合？

答：生成交付物的正文只应出现在 File/COS 和工具执行路径里，不应默认进入 compileRound 的 messages。Tool Result 外置（`FileOrigin.tool_result`）解决的是 Search/Fetch 等材料过大；C2 解决的是用户可见交付物。两者都复用 C1 读文件工具回读，但语义不同：前者是上下文指针，后者是 Artifact/Report。长报告还通过收紧 `create_report` 正文上限、Runtime 对 `max_output_tokens` 截断的 JSON 抢救（如补全 `create_report` 参数）和交付提示，降低“工具 JSON 被截断导致报告未落盘”的概率。

### 问：C2 如何验证已经完成？

答：分层验证：Protocol 对 `create_file`/`create_report` 输入摘要与结果 schema；`generated-file.renderer` 与 ArtifactsService 单测覆盖渲染、幂等、版本推进与 restore；集成测试覆盖 revise/restore 线性链与并发冲突；Web 覆盖 Artifact 卡片、Workbench 预览下载、基于版本修改与恢复确认；真实模型链路验收单报告、多报告、多格式文件与 Session 删除级联清理。不能把开发 Preview 里的 legacy Report fixture 当作生产专用 Report Workbench。

### 18.1 C2 面试口述版

> C2 把 Agent 输出从聊天文本升级成可持久化的交付物。C1 管读，C2 管写：模型通过 `create_file` 或 `create_report` 触发受控写入，File 层统一存 COS 和规范化正文，Artifact 层表达交付关系，报告再多一张 Report 表存标题、摘要和材料引用。多格式不增加新工具，只在 `create_file` 里按扩展名走 `renderGeneratedFile`；复杂 HTML 落地页用 `contentMode: html` 走原生文档路径，与 C5-B iframe 预览衔接。SSE 和快照里不 inline 巨型正文，Conversation 只展示工具活动和 Artifact 卡片，完整内容在 Workbench 预览下载。C2-D 在此基础上用 ArtifactSeries 做线性不可变版本：修改和恢复都追加新版本，current 指针用乐观并发更新，避免多 Run 静默覆盖。这样调研类任务可以 `web_search -> web_fetch -> create_report` 或 `create_file` HTML 报表闭环，又不会把 Passage 和报告正文反复堆进 prompt。

## 19. C3 Agent Sandbox & Cloud Execution

> 详细契约与验收见 [33-c3-agent-sandbox-cloud-execution.md](./33-c3-agent-sandbox-cloud-execution.md)、浏览器切片见 [34-c3-d-session-browser-agent.md](./34-c3-d-session-browser-agent.md)。面试口径以当前代码为准：C3-A～C3-D 已落地；Sandbox 默认 **fail-closed**（未配置 `SANDBOX_ENABLED` 与 Domain/镜像等对模型不可见）。

### 问：C3 相对「只在 Host 上跑 Tool」解决什么问题？

答：Search/Fetch、读文件、写 Artifact 都发生在 Host 或受控服务里，但模型一旦需要 **跑命令、装依赖、拉代码、开浏览器**，就在 Host 进程权限下执行，风险和噪声都不可接受。C3 把 **有副作用的执行面** 迁到 OpenSandbox 容器：Host Runtime 仍负责模型循环与审批，Sandbox 只执行 `bash` / 后台 job / 沙箱内 `agent-browser`，输出经 canonical Tool Message 与 Workbench Terminal 回传。

### 问：C3-A 的最小闭环是什么？

答：引入 `SandboxManager` + `OpenSandboxProvider`（及 fake Provider 便于 CI），把 Sandbox 当作**普通 Tool** 接入 Registry，而不是在 Runtime 里写死分支。C3-A 先打通 `execute_command` 与本地 `dev/opensandbox-local` 开发链路：Run-scoped 会话、Stage/Collect、timeout/cancel grace、投影层对 Sandbox 工具显式分支。未配置时工具不出现在 definitions，避免“半开启”状态。

### 问：C3-B 为什么把主工具改成 `bash`，并加策略审批？

答：要对齐 DSH 式前台 shell 体验，同时把 **network / install 类副作用** 从“模型自觉”改成 Host 强制策略。模型侧主工具名为 **`bash`**（`execute_command` 仅 Registry 别名，模型 definitions 最终只暴露 `bash`）：必填 `description`、可选 `workdir`、默认 timeout 120s（上限 600s）。`BashCommandPolicyService` 静态放行 `auto_execute` 命令；命中 network/install 规则时 Runtime 在 **`tool_dispatch_ready`** 创建 **升权 `tool_approval` Interrupt**，用户批准后对**当次调用**注入 OpenSandbox egress boost（v1 allowlist），而不是永久放开容器网络。

**技术细节**：

```text
model -> bash(description, command, ...)
  -> Policy 分类 (auto / needs_network / needs_install / deny)
  -> 需升权：Interrupt -> 用户 approve/reject
  -> OpenSandbox 执行（NO_COLOR / TERM=dumb / HARNESS_* env）
  -> renderBashResult() 纯文本 Tool Message（非 JSON _dump）
  -> 超长：tail 优先 spill -> Host Artifact + artifact:<id> 提示行
  -> Terminal 投影 + struct exitCode
```

### 问：C3-C Session 级 Sandbox 与后台 job 解决什么？

答：C3-B 每次 Run 新建沙箱成本高，且长命令会占满 Tool 超时。C3-C 改为 **Session 级** 实例：`sandbox_instances` 持久化 + Run **lease**（`releaseRunLease`），同 Session 多 Run 可复用容器。`bash` 支持 **`run_in_background`**；配套 **`job_output` / `job_list` / `job_kill`** 三工具，由 `SandboxJobWatcher` 默认 **wakeup** 通知（可 quiet / 限连续 wake）。egress 升级到 v2（词法 host + 扩展 allowlist + 审计）；审批 UI 展示 bash **`inputFiles`**，与 C1 附件语义对齐。API 进程 orphan 扫描为骨架能力，不假装跨重启续跑 job。

### 问：C3-D 浏览器能力为什么放在 Sandbox 里而不是 Host MCP？

答：公开页自动化需要 Chromium、下载与网络，属于 **高权限执行面**，与 C4「外连业务 MCP」边界不同。C3-D 在专用镜像注入 `AGENT_BROWSER_SESSION*`，沙箱内跑 **`agent-browser`**；URL 访问仍走 network 策略。PNG 等截图经 **`output` Collect** 导入 Host，成为 `fileKind: image` 的 Artifact，用户可在 Workbench 预览/下载，而不是把二进制塞进 Tool Message。当前阶段在用户 **network 审批** 后，默认 **不启用 Host 域名白名单**，由命令内 HTTPS 目标动态放行 OpenSandbox egress（可通过 env 恢复 C3-C v2 白名单强制）。

### 问：C3 与 K3.2 / C2 / Context 如何配合？

答：**升权 bash** 复用 K3.2 Tool Approval，审批前零副作用；reject 走 synthetic Tool Result 保持协议闭合。**Collect / spill** 复用 C2 File + Artifact 管线，但来源是 Sandbox 输出而非 `create_file` 模型参数。**bash 成功结果**进入 Tool Message 后仍受 Context Engineering 同轮/历史预算约束；Terminal 只负责人类可读投影。

### 问：C3 如何验证？

答：CI 用 fake Sandbox Provider 跑 `bash-render`、`bash-command-policy`、`bash.tool` 等单测与 API integration；真实 OpenSandbox + Docker 在 `dev/opensandbox-local` 与 docs/33 手工冒烟（echo、非零退出、pip/curl 审批、Collect、job 生命周期、agent-browser 截图）。不能把“Host 上直接 exec”当作已验收能力。

### 19.1 C3 面试口述版

> C3 解决的是“模型要写代码、跑命令、开浏览器，但不能在 Host 上裸奔”。我用 OpenSandbox 做执行面，Host 仍做 Model-led Loop 和 K3 审批。C3-B 把主工具收敛成 `bash`，用 Host 策略识别 network/install，批准后只对当次调用放开 egress；输出用 DSH 式纯文本 Tool Message，Workbench Terminal 展示全命令与 ANSI，太长就 spill 成 Artifact。C3-C 把 Sandbox 升到 Session 级并加后台 job 三件套，长任务靠 watcher 唤醒而不是堵死在前台 timeout。C3-D 在容器里跑 agent-browser，截图 Collect 成图片 Artifact。整条链路的共同点是：执行在沙箱，决策在模型，授权在 Runtime，展示在 Workbench。

## 20. C4 Host MCP Client & Tool Ecosystem

> 设计、验收与手工签字见 [35-c4-mcp-client.md](./35-c4-mcp-client.md) §12.1。C4 **只做** Streamable **HTTP** MCP Client；stdio、Session 级 MCP 覆盖、OAuth、marketplace 自动导入均不在范围。大 catalog 未配 allowlist 时仍整包进 definitions——按需 expose 属后续 **Kernel K5**。

### 问：C4 解决什么问题？

答：内置 `AGENT_TOOLS` 每接一个新系统就要发版；业务方也更希望用标准 **MCP Server** 暴露工具。C4 在 Host 内实现 MCP Client：Settings 配置 Server，Runtime 在 Run 快照内 **合并** MCP 与内置工具，模型以统一 Function Calling 调用；Credentials 与用户级配置落库加密，不进入 Event Tail 或 SSE。

### 问：C4-A 主链路怎么跑？

答：

```text
Settings / Admin API (PUT/PATCH + secrets[])
  -> DB: McpServerConfig + 加密 mcp_server_secrets
  -> reconcile: connect (HTTP) + listTools
  -> McpToolCatalog 过滤(enabled, enabledTools, defaultApproval)
  -> Run 创建：冻结 catalogGeneration + definitions 快照
  -> 模型 mcp__<serverName>__<rawName>(args)
  -> McpToolExecutor -> MCP SDK callTool
  -> canonical Tool Result + tool lifecycle events
```

**关键护栏**：Run 执行中若 catalog generation 变化，返回 **`mcpCatalogStale`**，避免半 Run 混用新旧 tool schema。Server 级 **`defaultApproval`** 与 **`required`** 接入 K3.2：MCP 副作用工具可在 dispatch 前批量审批。依赖部署 env **`HARNESS_SECRETS_MASTER_KEY`** 做 AES-GCM，API **永不**回传凭证明文。

### 问：C4-B 为什么要有 allowlist、instructions 和 Resource 三工具？

答：**B1 `enabledTools`**：像 Tushare 这类 200+ tools 的 Server，未配 allowlist 时仍整包进 definitions（过渡态），Settings 展示 **「可用 N / 共 M」**，PUT/PATCH 可编辑 URL、headers、超时与 allowlist。**B2 instructions → CE**：各 Server 的 MCP instructions 格式化后注入 Context Engineering，帮助模型理解工具域，而不把运维文本写进每个 Tool Result。**B3 可观测**：degraded/stale 文案、Run Context Debug 中 MCP 行、definitions token 告警，便于排障。**B4 Resources**：Resources **不**注册为 `mcp__*`（避免撑爆 definitions），Host 提供 `list_mcp_resources` / `list_mcp_resource_templates` / `read_mcp_resource`（参数 `server` = `serverName`），按需读取。

### 问：MCP 与 Workbench / Conversation 如何展示？

答：MCP 工具在 Activity 层与 Sandbox bash 一样，走 **`external_tool` 统一投影**（`tool-presentation` + `external-tool.contracts`）：Conversation block 与 Workbench 文案由 `tool-copy` 消费展示类型，而不是解析 `mcp__` 字符串。SSE / Checkpoint 的 `publicToolInput` 仍只暴露摘要字段（标题、计数、引用 id），不 inline 巨型参数 JSON。

### 问：C4 与 C3 / C6 边界是什么？

答：**C3** = Host 编排、Sandbox **内**执行命令与浏览器；**C4** = Host **外连**业务 MCP（行情、内部 API 等）。高权限 MCP 默认仍留在 Host 侧，不因 Sandbox 能跑 curl 就把业务凭证搬进容器。**C6 Skills** 提供任务流程/输出契约 Context，**不**扩大 Tool Policy 或 Sandbox 权限；与 C4 MCP 工具生态正交。

### 问：C4 如何验证？

答：`mcp-admin` integration、instructions 格式化单测、tool catalog/executor 单测、`pnpm check`；2026-09-24 手工签字覆盖 Settings（编辑/allowlist/折叠开关）、Workbench Context Debug、Tinyfish 等 Resource 读取。仓库已移除 Playwright E2E 套件，MCP 回归以 integration + agent-browser 手工/E2E 为主。

### 20.1 C4 面试口述版

> C4 解决的是“工具生态不能绑死在发版上”。我在 Host 里做 HTTP MCP Client：配置进 DB、凭证加密、reconcile 出 catalog，Run 创建时冻结 generation 和 definitions，执行期 stale 就明确失败。工具名统一 `mcp__server__tool`，审批复用 K3.2。大 Server 用 enabledTools 做人工子集，instructions 进 Context Engineering，Resources 则用三个 Host 工具按需读，避免把 resource 列表塞进 definitions。UI 层用 external_tool 统一 MCP 和 Sandbox 的卡片语义，和内置 web_search 的 Activity 投影解耦。

## 21. C5 Workbench 升级与 HTML 安全预览

> 契约见 [37-c5-workbench-ui-and-preview.md](./37-c5-workbench-ui-and-preview.md)；与 C2 原生 HTML 见 [31 §6.4](./31-c2-artifact-and-report-generation.md)。

### 问：C5-A 相对旧 Workbench 改了什么？

答：右侧工作台 IA 收敛为 **实时跟随（工具结果）| 文件（交付物）| 调试上下文**；不再在 Workbench 内重复整条执行时间线（过程感在对话区内联 tool_activity + Composer 上 Plan）。桌面端 **Resizable** 调整会话/工作台宽度并持久化；**工具结果 Tab** 用底栏 **Slider** 在同一 Run 的 business tool_call 序列间切换；手动拖 Slider 后 **pinned**，可「回到最新」。`create_file`/`create_report` 完成后可在 **实时跟随** 直接内联预览 Artifact（Markdown 或 HTML iframe），而不只显示工具摘要。

### 问：C5-B 为什么要 Host preview + CSP + iframe sandbox？

答：Agent 生成的 `.html` 不可信。若 preview 仍返回 Markdown 纯文本或 iframe 无策略，用户看不到真实网页，也存在脚本/外连风险。C5-B 让 **`GET …/artifacts/:id/preview`** 对 `agent_generated` + `html` 读 **original**（与 download 字节一致），响应带 **Content-Security-Policy**（如 `connect-src 'none'`、`script-src 'unsafe-inline'`）、**Referrer-Policy: no-referrer**、**Cache-Control: private, no-store**；Workbench 用 **同源 preview URL** 的 `<iframe sandbox="allow-scripts allow-same-origin allow-popups">` 嵌套，配合 C2 文档里的 **`<base target="_blank">`**，外链尽量新标签打开、减少 iframe 内钓鱼导航。

**要解决的问题**：不可信 HTML 在同源 cookie 环境下执行；preview URL 泄露；跨站 embed；inline 落地页与下载体验不一致。

**不做的代价（若不做）**：要么只显示 Markdown 源码，要么 `allow-scripts` 无 CSP 导致 XSS/外连；要么禁止 JS 导致 scroll/reveal 单页空白。

**当前代价**：preview 比 `file://` 下载更严——**外链 CDN script/CSS/字体/图片**常被 CSP 拦截（`img-src 'self' data:`），COS 直链图在 preview 里也可能不显示；**独立 preview 子域**（Phase 2）未做，同源 + inline JS 是可接受的折中。

### 问：C5-B 和 C2 `contentMode: html` 如何配合？

答：C2 负责 **写入**：默认 Markdown→受控 HTML；`contentMode: 'html'` 写入完整单页（校验 inline 资源边界）。C5-B 负责 **读取展示**：同一 `originalKey` 预览与下载；版本/revise 换 `artifactId` 即换 preview URL；Workbench **文件 Tab** 与 **实时跟随** 共用 `ArtifactPreviewBody`。

### 21.1 C5 面试口述版

> C5 把 Workbench 从“旁路调试面板”收成交付中心：Slider 对齐 Lovart 式单步工具视图，Resizable 对齐桌面效率，文件 Tab 承载 C2-D 版本与预览下载。C5-B 单独解决 HTML 不可信：我不把 HTML 当 Markdown 文本预览，而是 Host 出带 CSP 的 preview 响应，再用受限 sandbox iframe 嵌入；为复杂单页放行 inline script 但禁外连。生成侧用 C2 的 contentMode html 把落地页收进 create_file 主路径，避免 bash Collect 绕路。已知 preview 与下载在 CDN 资源上仍可能不一致，这是安全壳的 deliberate 代价，后续可以用 img-src 扩展或同源代理补。

## 22. C6 Skills（Phase 1）

> 契约见 [40-c6-skills.md](./40-c6-skills.md)。面试口径：**能力已闭环**，bundled Catalog 内容仍可为空；产品化（市场、自定义 Skill、E2E）在 Backlog。

### 问：C6 解决什么问题？

答：把可复用的任务说明、输入约束和输出契约从 System Prompt 里拆出来，变成可发现、可选、可版本化的 **Skill**。Skill 只改变模型看到的 Context，**不改变** Tool Policy、Sandbox 边界或 K3.2 审批语义。

### 问：模型怎么加载 Skill？

答：三条路径并存：

```text
显式：Run skillNames / Composer mention → Host read() → K5 注入完整 <skill_content>（通常跳过 Catalog）
隐式：未显式选择 → K5 注入精简 <skill_catalog> → 模型 skills.read(name) 拉正文
补充：skills.list(query) 仅查 Registry 元数据，非必经步骤
```

Host 在 `skills.read` 侧校验存在性、版本与 `modelCallable`；Skill 不得扩大权限。

### 问：Web 侧入口是什么？

答：Lexical Composer 支持 **`/`** typeahead、**`+`** 技能区、inline mention 与 Run 创建时的 `skillNames` 校验；用户气泡回放已选 Skill。`GET /api/skills` 与 Registry 同源。

### 22.1 C6 面试口述版

> Skills 是“怎么做”的可插拔说明书，不是新工具。我把 Registry、`skills.list/read` 和 K5 的 Catalog/显式注入串成最小闭环：用户或 Host 显式选 Skill 时直接注入正文；否则给 Catalog，让模型按需 read。Skill 永远绕不过既有 Tool 与 Sandbox 策略。当前 bundled 目录可以为空，Registry 壳子和 Composer 已可扩展，内容与市场属于后续 Backlog。

## 23. C7 User Memory MVP

> 契约见 [41-c7-user-memory.md](./41-c7-user-memory.md)。**C7-C** Delegation 门控未做。

### 问：C7 和 Skills 的边界？

答：**Skills** = 任务方法/输出契约（能力侧）；**Memory** = 同一 user 跨 Session 的偏好与稳定事实（用户侧）。两者共享 K5 `compileRound` 入口，但 Memory 块带 disclaimer，**不能**覆盖 System Prompt 或 Tool Policy。

### 问：为什么写用 Tool、读不用 Tool？

答：写需要模型在对话中**显式决策**“什么值得长期保存”，服务端做 eligibility、dedup、supersede 和 embed。读若开放 `memory_read` Tool，模型可能绕过 Retriever 的相似度 Gate、embedding 就绪检查和 token 预算。因此读路径是 **每 Model Round 编译前** `MemoryRetrieverService` 向量 Top-K → Gate → K5 渲染 `<user_memory>`；未注入的内容模型**不应编造**“记得”。

### 问：`memory_write` 的关键语义？

答：`create` / `update` / `delete`；修订同一事实必须 **update + memoryId**（来自注入块或上一轮 Tool 结果），避免同义 duplicate。门控拒绝调研结论、密钥等；Settings 可手动 CRUD 且展示 **共 N 条** 与 `indexingStatus`。写入后 embed（显式记住可同步，其余可 async/backfill）；pgvector 检索，小集合可 bypass 全量注入。

### 问：与 Context Engineering 如何配合？

答：`ContextCompileInput.memories` 由 Runtime 在 compile 前填充；`withMemories` 插入 system 区块，并在 disclaimer 中说明优先级低于当前用户指令。Injection trace 记录 included/omitted（预算、相似度、missing_embedding 等），便于 Workbench Debug；**不是**“Settings 有条数就等于每轮全量注入”。

### 23.1 C7 面试口述版

> 长期记忆我做成 embed-on-write、vector-recall-on-read。模型用 memory_write 落库，服务端门控并向量化的同时，编译前用当前用户问题做 Top-K 检索，命中才注入 user_memory。这样 Settings 里的 N 条是库存，不是每轮全量 prompt；也避免再跑一条 Run 结束的 Extractor LLM 双轨。Delegation 下 Worker 是否可读记忆留给 C7-C。

## 24. 面试表达模板

### 问：你在这个项目中负责了什么？

答：我先搭建了 pnpm monorepo 和 React/Vite + NestJS + Prisma/PostgreSQL 的工程基线，再通过 OpenAI 官方 SDK 的 `baseURL` 接入 OpenAI-compatible 对话。当前完成了 Session/Message/Run/Step 持久化、Function Calling Agent Loop、Search/Fetch 有界联网调查、C1 文件与多模态输入、C2 生成文件/报告 Artifact 与多格式交付（含原生 HTML）、C5 Workbench 升级与 HTML 安全预览、C3 OpenSandbox 执行面（bash/job/agent-browser）、C4 HTTP MCP Client 与 Settings、C6 Skills 与 C7 用户记忆（写 Tool + 向量读注入）、工具结果/交付物/Terminal 投影、客户端断线可恢复的 Durable Run，以及 Model Round 级 Context 编译、Tool Result 外置、transcript unit 压缩与工具链 integrity 校验。

### 问：SSE 为什么没有直接使用 WebSocket？

答：事件主体仍是服务端单向推送，SSE 的部署和消费模型更简单；Create、Cancel 等客户端动作使用独立 HTTP command。恢复依赖 run-scoped sequence、Last-Event-ID、Checkpoint 水位后的 Event Tail 和 snapshot fallback，而不是恢复原 TCP 连接。

### 问：为什么上下文由后端从 PostgreSQL 读取？

答：如果由 Web 回传完整历史，前端缓存会变成事实来源，刷新恢复、后台多会话流容易产生分叉。现在 Web 只提交本轮 content，API 先持久化 user message，再读取最近 20 条数据库历史。前端缓存只负责低延迟投影，流完成后由详情接口覆盖。

### 问：流式输出时如何保证用户消息立即出现？

答：提交时先完成本地状态事务：追加 user message、创建空 assistant 占位并清空输入框；网络请求只负责向已有 assistant message 追加 delta。这样 UI 不依赖模型完成时机，供应商失败时也不会丢失用户刚提交的内容。

### 问：Function Calling 是模型自己的 Agent Loop 吗？

答：模型只决定“返回最终文本”还是“返回工具名称和参数”，真正的 Loop 由应用实现。后端聚合分片参数、校验、执行工具、把结果放回上下文，再请求下一轮模型。40 次 Tool Call 上限、超时、取消和安全校验都必须由应用强制。

### 问：为什么 Web Fetch 不直接把整个网页放进上下文？

答：整页 HTML 同时包含脚本、导航、模板噪声和大量无关文本，直接注入会浪费上下文并放大 Prompt Injection。当前先提取 canonical Markdown，再做质量门、结构切块和 query-aware 排序，只返回可定位的抽取式 Passage。这是来源侧的安全阀；进入 Agent Loop 后，Context Engineering 还会统一计算 messages、Tool Definitions、Tool Results 和输出预留。若多轮 Fetch 后 Passage 仍撑爆预算，会 head-tail 预览 + 外置全文到 `tool_result` 文件，模型通过 C1 文件工具按 fileId 继续读。

### 问：为什么取消 Agent 总超时，不会导致工具无限调用？

答：取消的是整个 run 的墙上时钟，不是取消所有边界。单次模型和 Tool 仍有独立超时，用户取消会立即传播；每个 assistant run 还有 40 次 Tool Call 上限。达到上限后，最终回答请求完全不发送工具定义，并在服务端缓冲校验。因此正常复杂任务不会被累计耗时误杀，异常循环也仍然确定收敛。历史版本中的 Web URL/Passage/无新增内容边界已经删除，不应再作为当前目标架构讲解。

### 问：DeepSeek V4 既然兼容 OpenAI API，为什么还需要专门的 Model Adapter 优化？

答：兼容的是请求外形，不代表上下文语义完全相同。DeepSeek Thinking + Tool Calling 要求历史工具轮携带原生 `reasoning_content`，否则 Tool Call 上下文可能不完整；但最终回答的 reasoning 又不应在后续轮次反复回放。我在 Adapter 中解码流式 reasoning，Runtime/Repository 保存供应商无关的 canonical transcript，请求编译时只对包含 Tool Call 的 assistant 消息恢复 `reasoning_content`，最终回答只发送正文；并在发请求前做 transcript integrity 校验，避免 orphan tool 拖到供应商 400。同时按 provider 和 reasoning format 校验真正需要 native replay 的工具单元，并把 raw reasoning 排除在用户 SSE 和 UI 之外。

### 问：为什么 Context Engineering 要在每个 Model Round 执行？

答：Agent Loop 每轮都会新增 assistant Tool Call 和 Tool Result，输入规模和结构持续变化，只在 Run 开始时计算一次预算会失真。当前每轮 `compileRound` 先注入已有 compaction 摘要，再折叠更早 Tool Result 指针、估算 messages 与 Tool Definitions，达到 40k trigger 时压缩封闭历史；Tool Batch 结束后另走 `trimToolResults` 处理**本轮**结果的外置与 head-tail。编译完成后 Runtime 把指针写回 live transcript，避免重复落盘。全程保证 Tool Call/Result 配对完整，并为输出预留固定 prompt budget 份额。

### 问：Tool Result 被裁剪后，模型怎么拿到“被删掉”的部分？

答：普通 Search/Fetch 类结果超限时，Context 层把全文写入 Session 内的 `tool_result` 文件，模型上下文只保留预览和带 `fileId` 的说明，并明确提示用 `search_file` / `read_file_lines` 回读。历史轮次在 compile 时则直接收成 `[Tool Result stored: ...]` 指针。这不是新的 spill 工具，而是复用 C1 已有按需读文件能力，避免把外置内容和用户交付物（Artifact/Report）混为一谈。

### 问：为什么长报告要用 `create_report`，而不是在最终回答里写全文？

答：Conversation 和 Checkpoint 都按流式增量持久化，把整份报告写进 assistant 正文会同时伤害 UI、数据库和后续 Context。正式交付物应走工具：正文进入 File/COS，投影层只展示工具活动、Artifact 卡片和简短结论。`create_report` 还持久化 Report 元数据和可选来源/材料引用，便于 Workbench 预览下载和 Session 恢复；Chat 里重复全文对用户也没有独立文档的体验。

### 问：C2 的 Artifact 和 Context 里的 `tool_result` 外置文件有什么区别？

答：两者都落在 File 存储上，但 `FileOrigin` 和 UI 语义不同。`tool_result` 是 Context Engineering 为过大 Tool Result 做的内部外置，模型上下文里是指针说明，不是用户交付物。`agent_generated` + Artifact 是用户可见的生成结果，有 Workbench 卡片、下载和（C2-D）版本历史。模型回读都可以走 `search_file`/`read_file_lines`，但面试和架构讲解时必须分开，否则会把“省 prompt”和“交报告”混成一件事。

### 问：为什么需要 Sandbox，而不是让模型在 Host 上直接 bash？

答：Host 侧有数据库凭证、MCP secrets 和 Admin API，任意 `exec` 都会把多租户边界打穿。C3 把命令放进 OpenSandbox，默认 deny 网络，network/install 必须走 K3.2 升权审批；输出经 `renderBashResult` 与 Terminal 投影，过长 spill 为 Artifact，而不是写进 assistant 正文。

### 问：MCP 工具和内置工具有什么架构差异？

答：内置工具编译期进 `AGENT_TOOLS`；MCP 工具运行时 reconcile，公开名 `mcp__<server>__<tool>`，Run 快照绑定 catalog generation。未配 `enabledTools` 时大 Server 仍可能整包暴露——这是已知过渡态，收窄靠 Settings allowlist，长期靠 K5 按需 expose。Resources 不注册为 MCP 工具名，而用 Host 三工具按需读。

### 问：Compaction 为什么引入 transcript unit？

答：按 message 条数切分会截断 Tool Batch，制造 orphan tool 和 DeepSeek 400。现在按封闭 Tool Unit 切分前缀做摘要，并持久化 `coveredUnitCount`；失败 rollback 并可用 `MODEL_TRANSCRIPT_INTEGRITY_ERROR` 终止 Run，而不是把损坏 transcript 发给模型。

### 问：Skills 和 User Memory 会不会让 Context 失控？

答：两者都是 K5 候选来源，不是无条件 append。Skill 显式路径跳过 Catalog 但仍受 compile 预算约束；隐式 Catalog 只含元数据，正文靠 `skills.read`。Memory 走 Retriever Gate 和 token 预算，未命中就不注入；注入块明确低于当前用户指令。K5 全面优化尚未完成的是统一 trace、Catalog 总量 cap 和多来源优先级，而不是“有没有接上 compile”。

## K3.3 Steer & Follow-up 面试专题

### 问：Follow-up 和 Steer 的区别是什么？

答：Follow-up 是“提前发送、等待下一轮执行”的普通跨轮消息。运行中提交后先进入 Pending User Input 队列，不进入当前 Run Context，也不立即显示为正式 user message；当前 Run completed 后按 Session FIFO 领取，创建一条完全复用普通 Create Run/Executor/Transcript 流程的新 Run。Steer 是对当前 Runtime 的运行中指导，只有用户明确点击“引导模型”才从 pending follow-up 原子升级为 steer，并且只在完整 Tool Batch 提交后、下一轮模型请求前的安全边界批量注入。前者改变下一轮任务，后者改变当前 Runtime 的下一步方向。

### 问：为什么单独建 PendingUserInput，而不是直接写 Message？

答：正式 Message 会直接进入后续 Context，无法表达“用户已经发送但还没有被当前或下一轮 Runtime 消费”的阶段，也难以安全实现一次性领取。独立事实层提供 `pending/consumed/rejected/cancelled` 状态、Session sequence、幂等键和 CAS；只有 Follow-up 被领取创建新 Run 时才写正式 Message，Steer 被安全边界消费时才写 canonical transcript。

### 问：如何保证多个 Follow-up 串行而不创建重复 Run？

答：领取逻辑在事务内按 Session sequence 找最早 pending follow-up，并用 `pending -> consumed` CAS 只成功一次。随后在同一套普通 Run 创建逻辑中检查 Session active-run 唯一性，创建 user message、assistant draft 和 queued Run。terminal 重复事件、重复点击和断线重连都会再次经过 CAS/幂等键，因此不会重复消费或创建并发 Run。

### 问：为什么 Follow-up 有时后端已经执行，页面却要刷新才能看到？

答：旧前端只在旧 Run terminal 后读取一次 Session Detail。terminal 广播和 Follow-up dispatcher 创建新 Run 之间存在短事务窗口，前端可能读到暂时没有 active Run 的快照，从而漏掉新 Run。修复后 terminal 收尾使用短暂幂等重试读取 Session；一旦发现新 active Run，就立即加载正式 user message 并启动下一轮 SSE observer。这样队列消息在真正被领取时进入对话，不需要刷新页面。

### 问：Follow-up 执行时再次发送消息为什么会出现 active-run 冲突？

答：前端原来只依赖 React 的 `pendingSessions` 状态。Follow-up 新 Run 刚创建或 observer 切换期间，这个状态可能暂时是旧值，于是第二条消息错误地走普通 Create Run；后端检测到 Session 已有 active Run 后正确拒绝。修复后发送入口同时检查最新 `pendingSessionsRef` 和当前 Session 的 `activeRunId`，只要任一存在，就统一提交 Pending User Input；Composer 也用 `activeRunId` 补充运行态，覆盖 React 状态刷新窗口。

### 问：为什么 Follow-up 不需要用户点击“引导模型”？

答：“引导模型”是 Steer 操作，不是普通队列调度按钮。Follow-up 的语义是下一轮普通对话，当前 Run 正常完成后由 terminal 路径自动领取并启动下一条普通 Run；如果 Run failed/cancelled，队列按设计暂停，用户现在可以在具体队列项上点击“发送”，按指定 `pendingInputId` 创建下一条普通 Run。这样不会把 Steer 的安全边界语义和 Follow-up 的 FIFO 调度混在一起。

### 问：如何验证 Follow-up 交互没有依赖前端乐观猜测？

答：队列列表、状态、消费结果和顺序以服务端 PendingUserInput/Snapshot/SSE 为 canonical source。前端提交时只显示 pending 队列卡片；user bubble 只有在 Session Detail 返回已创建的正式 Message 后才出现。真实浏览器验证覆盖运行中提交、连续多条 Follow-up、自动串行执行、无需刷新进入下一轮以及执行期间继续提交；单元测试和 TypeScript 编译负责 reducer/API 边界，浏览器黑盒负责真实模型、SSE 和 React 状态切换的组合时序。

## K3 Runtime Control 竞态处理专题

### 问：为什么 Interrupt、Steer 和 Follow-up 要共用一个 PendingUserInput 控制面？

答：它们都存在“用户已经提交，但还不能立即写入当前模型上下文”的阶段。`PendingUserInput` 保存 `kind`、`status`、Session `sequence` 和幂等键，把用户意图与 Runtime 执行解耦：Follow-up 等待下一轮，Steer 等待安全边界，Clarification/Approval 则由 Runtime Interrupt 等待并通过独立 command 响应。这样前端断线或刷新不会决定一条输入是否已经被消费，数据库状态才是事实来源。

### 问：Steer 的安全边界是什么？为什么不能收到消息就立刻改 Context？

答：Steer 不应打断当前模型请求或正在执行的 Tool。Runtime 只在模型轮次之间、完整 Tool Batch 已提交之后领取 pending Steer，并把同一批内容作为下一轮 user additions 一次性加入 canonical transcript。领取使用 `pending -> consumed` 条件更新，重复事件或重复点击只能有一个执行者成功，因此不会出现同一条指导触发两次模型轮次。

### 问：final_answer 阶段提交 Steer 的竞态如何处理？

答：如果 Steer 在 final-answer 请求前到达，可以在 `onBeforeModelRequest(finalResponseOnly)` 边界直接降级为 Follow-up；如果最终回答已经开始流式输出，这个边界已经过去，不能再依赖前置回调。当前在 Run 终态、下一轮 dispatcher 启动前再做一次条件降级，作为第二道幂等保险。两次都只更新仍为 `kind=steer,status=pending` 的记录，所以重复执行安全，也不会伪装成“当前回答已应用”。

### 问：Clarification 和 Tool Approval 的控制语义有什么不同？

答：Clarification 解决“模型缺少用户语义”，回答会作为同一 Runtime 下一轮的 user 事实；Tool Approval 解决“工具副作用是否被授权”，审批前必须不执行 Tool，reject 则为原 Tool Call 写入 synthetic Tool Result，保持 assistant Tool Call 与 Tool Message 协议闭合。两者都由唯一 `interruptId` 关联，通过 Runtime command 响应，普通 Steer/Follow-up 不能绕过 pending Interrupt。

### 问：取消、断线和重复命令为什么不会把状态弄乱？

答：控制动作和 SSE 观察是分离的：断开 SSE 只停止观察，不取消 Runtime；取消通过独立 HTTP command 传播 AbortSignal。Run Event 使用严格递增 `seq`，客户端以 cursor 去重并在断档时回退 Snapshot。取消时服务端先把未完成 Tool 写成 cancelled Result，再关闭 Activity/Assistant Projection，最后用终态 CAS 提交 Run。重复取消、重复审批或重复消费遇到已改变的状态会被条件更新拒绝或幂等返回。

### 问：为什么发送 Follow-up 采用“按条发送”，而不是队列顶部一个统一按钮？

答：队列中的每条消息可能是不同意图，用户需要明确选择发送哪一条。服务端按 `pendingInputId` 做原子领取，创建 Run 后前端立即追加真实 `userMessageId` 对应的普通用户消息；其他 pending 条目保持不变。队列上限当前为 3 条，删除或发送后重新获得容量。

### 问：为什么不引入 Runtime Checkpoint 来解决所有问题？

答：当前目标是轻量控制面一致性，而不是跨进程恢复模型执行现场。Stop 只结束当前 Run，Continue/Follow-up 基于已持久化 canonical transcript 创建新 Run；工具执行现场、未完成模型请求和进程内 Interrupt 不承诺恢复。这样只增加 Session detail 恢复、条件更新、终态收尾和单项发送接口，不引入新的 Run 状态、跨表大事务或复杂兼容层。

### 面试总结

> 这套 Runtime 控制面的核心不是增加很多按钮，而是把“用户意图何时进入模型上下文”变成可持久化、可审计、可条件更新的状态。Interrupt 负责等待并恢复控制流，Steer 只在安全边界进入当前 Runtime，Follow-up 在终态后创建下一轮；SSE 只负责观察，数据库 transcript 和 pending input 才是事实。对于 final_answer、取消、断线和重复点击等竞态，我优先使用边界上的 CAS、幂等键、严格 sequence 和终态闭合，而不是引入重量级恢复机制。

### 当前回归结论

本轮已手动验证 K3 核心交互：`final_answer` 阶段 Steer 会自动降级并启动下一轮；Stop 后队列保留；Follow-up 支持按条发送；队列上限为 3 条且第 4 条明确拒绝；删除/发送会释放容量；刷新、断线和重复点击后状态保持一致。Continue 的上下文恢复仍归入后续 Context Engineering 阶段，不作为 K3 已验收能力。

### 问：为什么 HTML 预览和下载有时看起来不一样？

答：下载后在浏览器打开没有 Host CSP；Workbench preview 有 CSP 和 sandbox，故意限制外链 script、stylesheet、`fetch` 和多数外链图片（当前 `img-src 'self' data:`）。单文件 inline 的 JS/CSS 应对齐；依赖 CDN 的模板在 preview 里可能缺样式或动效。这不是两套文件内容，而是 **预览安全壳** 与 **本地完整浏览器** 的差异；后续可扩展 CSP 或同源代理 COS 图片。

## 25. C1 长附件通读：读工具演进 + CE 补丁（2026-09）

> 上文 §17、§14 保留当时实现口径；本节是同一问题线上复盘后的**补充**，细节见 [38-c1-file-read-and-search-tools.md](./38-c1-file-read-and-search-tools.md)、CE [03](./03-context-engineering.md) §13。

**现象**：用户上传长 docx 要求通读/审阅，Run 里 **Tool 很多、每次只读几十行**，常读不全；坏 case 里还有 bash 解 docx 绕读工具。

**根因（两层）**  
1. **读工具**：原先主要是 `read_file_lines`，单次行数 cap 小，模型容易从第 1 行机械分页；缺少「先 outline / 小文一次给够，再块读」的分轨。  
2. **Context Engineering**：历史折叠把 **`read_file` 结果也收成 stored 指针**，模型像「读失忆」，反复 read 或误读 spill 文件。

**改动（简述）**  
- **P0**：`read_file`（`file | section | lines`）+ 厘清 `search_file`（定位）；调大 lines cap；补 System / tool / `file_ref` 读稿说明。  
- **P0.5 CE**：file-tool **历史不 stored**；最近 Tool Unit 多保留 1 个（2→3）。  
- **验收**：docx 通读允许 **规划好的 lines 分块** 读满全文，不强制 search/section（无标题 docx 用 section 反而更费轮次）。

**面试口述（约 1 分钟）**  

> 长附件审阅 Tool 爆炸，不只看模型，我用 Run 回放拆成读粒度和 CE 两层：行读 cap 太小导致机械分页；CE 又把 read 结果折叠成指针造成读失忆。我做了 read_file 三 scope、search 只做定位，以及 file-tool 在 CE 里既不静默 spill 也不历史 stored，并用 docx 冒烟对比前后 read 次数和行覆盖。

## 26. 多模态附件：配额拆分与图片上下文预算（2026-11）

两个问题都被用户描述成"传不上去 / 上下文爆了"，但限制层不同：一个是**请求配额**，一个是**模型上下文层的 token 预算**。

**一、图片和文件要分开配额。** 原来两类共用"一条消息最多 4 个附件"，9 张截图这种正常需求传不上去，图片多时文件也传不了，反之亦然。拆成 `9 图 / 4 文件`，请求体只保留 `sessionAttachmentsMax = 13` 做总数护栏——因为 Zod schema 只看到 `attachmentIds`，看不到 `fileKind`；真正的分类上限放在 `RunCommandService` 加载附件之后按类型分组判断，错误码也拆成 `TOO_MANY_IMAGE_ATTACHMENTS` / `TOO_MANY_FILE_ATTACHMENTS`，旧的 `TOO_MANY_ATTACHMENTS` 保留兼容老客户端。Web、Android、iOS、Harmony 的 Composer 同步按类型计数，上传前的预占名额也要分类累加，否则并发多选仍会算错。9 和 4 远低于供应商上限（DeepSeek 单请求 600 张、单图 32MiB），限制主要来自 UI 可读性和上下文成本；数值可以调，重点是**两类资源独立计价**。

**二、图片在 token 预算里被当成了 0。** `ContextEngineeringService.toTokenizerMessage()` 把 `image_ref` 渲染成空串，而 tokenizer 只能估文本，于是 9 张图在账面上等于 0 token，压缩阈值和超限判断全部失真。改法是文本照旧走 tokenizer，图片按供应商单图上限 1024 保守计价：`estimated = textTokens + imageCount × 1024`；`toTokenizerMessage()` 改成渲染 `[image_ref fileId=...]`，让日志、摘要输入和估算至少能看到图片身份。这里故意用上限而不是平均值——低估会让请求被供应商拒绝或静默截断，高估只是提前省掉几张历史图，属于可接受的失败方向。

**三、超预算时按"可恢复性"决定保护还是回收。** 文件正文不在 transcript 里，压缩掉就真的读不到了，所以 `file_ref` 所在的 unit 必须被保护（`findProtectedUnitStart` 命中 `hasFileReference` 就前移保护边界）。图片没有文本正文，`read_file` 也读不了，保留价值随时间衰减，因此允许从最旧开始替换成 `[image omitted fileId=...]` 占位；同一 `fileId` 的所有出现位置一起替换，避免历史里残留未计价的图片。性能上最初写成"每省一张就全量重算一次 token"，是 O(n²)，改成先用 `(1024 − 占位估算)` 解出大致张数，再用真实 tokenizer 校正。

**四、一个自己引入又修掉的回归。** 第一版顺手把 `image_ref` 也加进 `hasFileReference`，理由是"图片不能被摘要静默吞掉"。结果 `findProtectedUnitStart()` 在最早一张图处把保护边界拉到 0，`compact()` 直接 `return null`——只要首条消息带图，这条会话就永远无法压缩，而且不报错，只是悄悄变慢变贵。发现方式是写探针用例构造"首图 + 大段历史"，断言 `compactionTriggered === true` 得到 `false`。结论是保护与回收是两套语义，用"能否重新取回原始内容"做判定标准，比逐个类型打补丁更稳。

**已知边界**：图片省略只在单轮内生效，下一轮会从 `messageAttachment` 重建 `image_ref` 重新计算（触发条件接近 566K 输入预算，而压缩阈值是 40K，正常路径走不到；要做持久化需新增记录已省略 `fileId` 的字段）。每次请求现签 COS URL 会打断供应商的 KV prefix cache，彻底解法是接 DeepSeek Files API 的稳定 `file_id`。另外 WebP 预览（1600px / quality 82）省的是传输字节和请求体大小，不省 token，两者别混讲。

## 27. 通用图片搜索工具：多源抽象、同源缓存与前端图文渲染（2026-12）

**一、技术选型与能力边界**
- 参照 `web_search` / `web_fetch`，将图片检索抽象为通用原子工具 `image_search`，一处建设同时服务聊天 Markdown 回复、正式报告、HTML 交付物与后续 PPT 配图，而不是绑定在 `ppt_export` 内部。
- 内部通过 `ImageSearchProviderAdapter` + `IMAGE_SEARCH_PROVIDERS_TOKEN` 封装多图源（目前已接入 Pexels 与 Pixabay），通过 `IMAGE_SEARCH_PROVIDERS=pexels,pixabay` 控制优先级与降级；对外契约（`imageSearchToolResultSchema`）只暴露标准化元数据与同源 URL，上层模型与前端完全无感。
- 当前边界：仅覆盖免版权摄影图库检索与本地磁盘缓存，不包含 AI 生图与分布式对象存储同步（多实例部署需将 `media-cache` 挂载共享盘或切至 COS）。

**二、真实遇到的难点与踩坑**
1. **图源参数与链接时效差异**：Pexels 使用 `orientation=landscape|portrait|square` 与十六进制/英文颜色；Pixabay 仅支持 `horizontal|vertical`、`q` 上限 100 字符、颜色仅支持 14 个固定枚举且返回的临时下载链接约 24 小时过期。
2. **预览 CSP 与国内网络限制**：仓库 HTML 预览强约束 `img-src 'self' data:`，外链图片会被直接拦截；同时国内服务器/用户浏览器直连海外图库 CDN 延迟高且偶发裂图。
3. **Streamdown 图片 hover 蒙版错位**：给 `.markdown-content img` 加上 `max-height: 320px` 后，宽图在高度受限时 `width: auto` 缩窄，但外层 `[data-streamdown='image-wrapper']` 仍停留在原 `max-width`，导致图片右侧多出一截灰色蒙版；同时浅底黑字的下载按钮在图片暗/亮角上对比度不足。

**三、方案与工程取舍**
- **同源缓存代理（`/api/media/images/:fileName`）**：服务端拿到候选后即刻并发拉取并原子落盘（`.tmp` + `rename`）到 `<ARTIFACT_ROOT>/media-cache/images/`，工具返回 `/api/media/images/<provider>-<id>.<ext>`。相比直接返回外链，一次解决国内访问慢、Pixabay 链接过期、HTML 预览 CSP 拦截及后续 PPTX 导出内联四个问题；接口侧用严格正则白名单 `/^[a-z0-9-]+-[a-zA-Z0-9_-]{1,80}\.(?:jpg|jpeg|png|webp)$/` 防路径穿越。
- **主源失败自动降级与冗余拉取**：按 `count + 2` 拉取候选并限流并发下载，单张下载失败静默跳过、主源异常自动切次源，保证最终返回可用图片；对重复查询做 10 分钟内存 TTL 缓存节省外部配额。
- **前端样式对齐**：将 `max-width` 上移到 `[data-streamdown='image-wrapper']`，内层 `img` 设为 `width: 100%; object-fit: cover;`，使蒙版与图片严格等宽；下载按钮改为深色半透明毛玻璃（`oklch(0.16 0 0 / 0.72)` + 白字）并用 `outline: 1px solid oklch(0 0 0 / 0.1)` 替代边框，避免杂色边缘。

**四、面试表述（可由代码与测试直接验证）**

> 为了让聊天 Markdown、报告和 HTML 交付物都能稳定配图，我把 `image_search` 做成了和 `web_search` 同级的通用工具：内部用 `ImageSearchProviderAdapter` 屏蔽 Pexels/Pixabay 的参数与限流差异并支持优先级降级；服务端落盘缓存后通过 `/api/media/images/:fileName` 同源分发，既绕开 HTML 预览的 `img-src 'self'` CSP 限制和海外 CDN 抖动，也为后续 PPTX 导出内联图片复用同一份本地资产。

## 28. Agent 轨迹可观测性：OpenTelemetry + OpenInference 与 Arize Phoenix 落地（2026-12）

**一、实际使用的技术和边界**
- 在 `apps/api` 中基于 `@opentelemetry/api`、`@opentelemetry/sdk-trace-node`、`@opentelemetry/exporter-trace-otlp-proto` 和 `AsyncLocalStorageContextManager` 实现 `@Global()` `TracingModule`，按 **OpenInference 语义约定** 埋点 `agent.run`（`AGENT`）→ `context.compaction`（`CHAIN`）/ `llm.round`（`LLM`）→ `tool.execute`（`TOOL`），对接单容器部署的 **Arize Phoenix**。
- 与 DSH（`ui-trajectory`）将轨迹内嵌在产品前端不同，本方案定位为**研发内部排查与跨会话分析工具**（看瀑布图、TTFT/解码速度拆分、单轮与整次 Run 缓存命中率 `harness.cache_hit_pct`、上下文预算占用、暴露工具列表、Session 串联与 Playground 单轮复现），不向终端用户暴露。Phoenix 仅监听 `127.0.0.1:6006`，线上通过 SSH 本地端口转发访问。

**二、真实遇到的 bug 或设计难点**
1. **异步生成器跨 `yield` 上下文污染**：`AgentRuntimeService.run` 是 `async *` 生成器，如果在内层 `llm.round` 上直接用 `startActiveSpan`，跨 `yield` 后 `AsyncLocalStorage` 上下文可能错乱或泄漏到外层。
2. **Phoenix v22 默认鉴权与 OTLP 协议格式差异**：`arizephoenix/phoenix:latest`（v22）默认开启 Authentication 导致 `/v1/traces` 返回 `401`；解决鉴权后，`@opentelemetry/exporter-trace-otlp-http` 默认发送 `application/json` 触发 Phoenix 返回 `415 Unsupported Media Type`（Phoenix `/v1/traces` 仅接收 Protobuf）；此外 Phoenix compose 默认映射的 `4317`（OTLP gRPC）会与本项目前端 `apps/web` 的 `4317` 端口冲突。
3. **摘要回退路径单测回归**：在 `ContextEngineeringService.runCompactionModelCall` 的 `generateText` 回退分支里无条件提前调用 `this.estimate(messages)` 计算上报 token，导致原有单测 `batches compaction units in O(N)` 断言 `summaryEstimateCalls === 1` 失败（实际变成 2 次）。

**三、采取的解决方案和取舍**
- **生命周期拆分**：`RunExecutor.execute`、`runReadyToolCall` 和 `compact` 均为普通 `async` 方法，使用 `TracingService.withSpan` 自动管理父子上下文与异常捕获；`async *` 生成器内的 `llm.round` 改用显式 `startSpan()` + `finally { end() }`，避免跨 `yield` 绑定活跃上下文。
- **OTLP Protobuf 与端口隔离**：切换为 `@opentelemetry/exporter-trace-otlp-proto`，在 `docker-compose.yml` 中移除 `4317` 映射、仅绑定 `127.0.0.1:6006:6006` 并设置本地环境 `PHOENIX_ENABLE_AUTH=false`；线上不开放公网安全组，通过 `ssh -N -L 6006:127.0.0.1:6006` 访问。
- **按需估算与安全边界**：`runCompactionModelCall` 只在 `input.userId || this.tracing?.isEnabled()` 时才触发 fallback token 估算；所有 Trace 正文经过 `redactSecrets` 脱敏与 `OTEL_TRACE_MAX_ATTR_CHARS`（16KB）截断，超长工具原文不进 Trace 库，而是通过 `harness.tool_call_id` 回查 `agent_run_tool_outputs`；同时将每轮 `firstTokenAtMs`/`firstTokenKind` 同步写入 `agent_run_steps.metadata`。

**四、面试表述（可由代码与测试直接验证）**

> 为了做研发内部跨会话排查和性能剖析，我没有直接照搬 DSH 在前端重做一套 Event Ledger，而是在 NestJS 后端基于标准 OpenTelemetry + OpenInference 语义约定做了轻量 `TracingModule`，异步批量导出到单容器部署的 Arize Phoenix。针对 `async *` 生成器跨 `yield` 容易破坏 `AsyncLocalStorage` 的问题，我对 `llm.round` 采用显式 `startSpan/end`，并记录了 TTFT、解码吞吐、单轮/整次缓存命中率、上下文占用率和暴露工具集；线上把 Phoenix 锁在 `127.0.0.1:6006` 靠 SSH 隧道访问，既保证公网零暴露面，也不锁定具体观测厂商。

## 29. 追加规则

每个阶段只追加四类内容：

1. 实际使用的技术和边界。
2. 真实遇到的 bug 或设计难点。
3. 采取的解决方案和取舍。
4. 可以被测试或代码引用验证的面试表述。

没有实际难点的阶段只记录技术点和当前限制，不强行制造“挑战”。
