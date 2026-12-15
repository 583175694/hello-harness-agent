# 阶段一、阶段二协议（历史演进快照）

> **文档状态**：本文记录早期阶段一/阶段二协议演进；**现网完整 API 与 Run/SSE 契约以 [11-api-protocol.md](../11-api-protocol.md) 与 [26-connection-durable-agent-loop.md](../26-connection-durable-agent-loop.md) 为准**（2026-12-15 同步）。

## 1. 协议原则

```text
Protocol = 跨前后端共享的领域数据和 schema
SSE      = 事件传输方式
Provider = OpenAI-compatible 厂商格式
UI       = 协议数据的展示投影
```

Web/API 只依赖 `packages/agent-protocol` 的 schema，不直接共享 OpenAI SDK 类型。供应商字段在 API 适配层转换为本协议对象。

协议版本当前为 `0.19.0`（`packages/agent-protocol/src/index.ts`）。新增字段优先保持可选；改变字段语义或删除字段时升级协议版本。

## 2. 阶段一：纯对话协议

### 2.1 消息

所有模型消息都可以携带可选 `id` 和 `createdAt`。跨 HTTP 边界恢复时使用单独的 `PersistedMessage`，其 ID、时间和 sessionId 均为必填。

```ts
type ChatMessage =
  | { role: 'user'; content: string; id?: string; createdAt?: string }
  | { role: 'assistant'; content?: string; toolCalls?: ToolCall[]; id?: string; createdAt?: string }
  | { role: 'system'; content: string; id?: string; createdAt?: string }
  | { role: 'tool'; content: string; toolCallId: string; id?: string; createdAt?: string };
```

阶段一实际只使用 `user`、`assistant`，但从现在开始保留 `system`、`tool` 是为了让阶段二不需要重写消息联合类型。

### 2.2 持久化会话请求

```ts
type SessionChatRequest = { content: string };
```

当前接口（`/chat/stream` 已移除，统一走 Run 模型）：

```text
POST   /api/agent/sessions
GET    /api/agent/sessions
GET    /api/agent/sessions/:sessionId
DELETE /api/agent/sessions/:sessionId
POST   /api/agent/sessions/:sessionId/runs
GET    /api/agent/runs/:runId/events
POST   /api/agent/sessions/:sessionId/title/generate
```

### 2.3 Chat SSE 事件

SSE 的每条 `data` 都是以下联合类型之一：

```ts
type ChatStreamEvent =
  | {
      type: 'tool.started';
      messageId: string;
      blockId: string;
      toolCallId: string;
      toolName: string;
      title: string;
      input: { query: string };
      startedAt: string;
    }
  | {
      type: 'tool.completed';
      messageId: string;
      blockId: string;
      toolCallId: string;
      toolName: string;
      completedAt: string;
      durationMs: number;
      result: SearchToolResult;
    }
  | {
      type: 'tool.failed';
      messageId: string;
      blockId: string;
      toolCallId: string;
      toolName: string;
      completedAt: string;
      durationMs: number;
      code: string;
      detail: string;
    }
  | {
      type: 'tool.cancelled';
      messageId: string;
      blockId: string;
      toolCallId: string;
      toolName: string;
      completedAt: string;
      durationMs: number;
      code: string;
      detail: string;
    }
  | { type: 'message.delta'; messageId: string; blockId: string; delta: string }
  | { type: 'message.completed'; messageId: string; model: string }
  | { type: 'stream.failed'; code: string; detail: string };
```

`messageId` 把本轮所有事件绑定到同一条 assistant 消息；`blockId` 标识其中一个稳定内容块。text 增量到达 API 后立即向 SSE 写出，不等待当前模型轮次结束；reasoning 只在 Runtime 内聚合，不进入普通 Conversation SSE。工具事件插入一个 tool activity block，完成、失败或取消事件通过 `toolCallId/blockId` 原位更新，不追加重复活动。`tool.started.title` 是后端确定的用户可见名称，保证实时展示和刷新恢复一致。完成事件中的 Message ID 是最终持久化 ID。

### 2.4 Assistant 有序内容块

Conversation 的展示与恢复事实是按真实发生顺序保存的内容块：

```ts
type AssistantContentBlock =
  | { id: string; type: 'text'; content: string }
  | {
      id: string;
      type: 'tool_activity';
      toolCallId: string;
      toolName: string;
      status: 'running' | 'completed' | 'failed' | 'cancelled';
      title: string;
      summary?: string;
      startedAt: string;
      completedAt?: string;
      durationMs?: number;
    };
```

成功完成的 assistant turn 将 `blocks` 保存到 Message metadata，顺序可以是 `text（工具前言）→ tool_activity → text（下一工具前言）→ tool_activity → text（最终回答）`。`Message.content` 仍只由所有 text blocks 顺序拼接生成；工具 UI 标题、状态或摘要不注入模型。Raw reasoning 只保存在 canonical transcript，不进入这些 UI blocks。下一轮模型上下文由 durable canonical transcript 恢复，不能从 UI blocks 反向重建。

客户端只提交本轮 content。Run 执行链从 durable canonical transcript 恢复历史：完整回放 Tool Call 关联单元和最终正文，但不回放无 Tool Call 最终 Round 的 reasoning。主动预算、压缩和淘汰留给后续 Context Engineering。

## 3. 阶段二：Function Calling 协议

阶段二已实现结构化调用、最小工具执行器和 Chat 请求内的循环，但不包含权限模型、长任务调度器或 durable Run。

### 3.1 工具声明

```ts
type ToolDefinition = {
  name: string;
  description?: string;
  parameters: Record<string, unknown>; // JSON Schema object
};
```

### 3.2 Assistant 调用和 Tool 结果

```ts
type ToolCall = {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
};

type ToolResult = {
  toolCallId: string;
  content: string;
  isError: boolean;
};
```

模型供应商通常把 arguments 返回为 JSON 字符串，API 适配层负责解析和校验后，才转换为 `Record<string, unknown>`；未经解析的供应商对象不直接传到 Web。

阶段二的最小循环是：

```text
messages + tools
  -> model
  -> assistant(reasoning + toolCalls)
  -> application executes tool
  -> tool message
  -> model
  -> assistant(reasoning + final content)
```

最后一个无 Tool Call assistant round 的 reasoning 可以保存用于会话事实和诊断，但下一用户轮次只回放 final content；前序 Tool Call round 的 reasoning 必须与 Tool Call/Tool Result 一起原样回放。

这仍然可以在一次 HTTP 请求或一次 Chat SSE 内完成，不代表已经具备可恢复的 Agent Run。

当前实现的 `web_search` 固定只接收 `query`，后端一次只启用 Bocha 或 Serper。每次搜索最多返回 10 条标准化结果；Runtime 采用 Tool Turn 分池（默认 40 investigation + 3 delivery turn，`update_plan`/`tool_search` 不计 turn）。工具事件用最终 assistant `messageId` 关联；运行详情已分层至 `AgentRunDetail` 与 COS（[42-agent-data-persistence-and-cutover.md](../42-agent-data-persistence-and-cutover.md)）。

阶段二及后续已实现以下模型可见工具契约：

```ts
type WebFetchInput = {
  urls: string[];
  query?: string;
};
```

`urls` 接受 1-5 个地址，结果按 URL 使用部分成功语义。`web_fetch` 已改为通过 **Node 原生 `fetch` (undici)** 批量获取原始响应（支持 HTML/JSON/PDF，10s 超时），再由 JSDOM + Mozilla Readability + Turndown 或 PdfContentExtractor 生成规范化正文，并返回字符 n-gram 筛选的抽取式原文 passage。模型可以 Fetch 任意通过安全 Guard 的公开 URL，由 Projection 派生 provenance 和 canonical source；进入模型上下文的 Tool Result 受 Context Engineering 裁剪、128k 步进折叠与 160k 增量压缩约束。完整设计见 `23-web-fetch-tool.md` 和 `25-model-led-tool-boundary.md`。

## 4. 演进现状（原不属本阶段项大多已落地）

- `runId`、事件序号、断线 replay、`AgentRunDetail` 分层存储、steer/follow-up/cancel、Report/Artifact、工具审批与只读并发调度、User Memory 均**已在后续阶段落地**（见 [implementation-status.md](../implementation-status.md)）；仅 **Delegation / Worker** 仍未实现。
