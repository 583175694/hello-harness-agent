# Reasoning Context Transcript（推理上下文与异常终态闭合）

> **定位**：规范 DeepSeek V4 Thinking + Tool Calling 的 canonical `ModelTranscriptItem` 存储、跨用户轮次选择性 `reasoning_content` 回放、模型切换兼容校验，以及 `cancelled`/有进展 `failed` Run 的部分正文保留与协议闭合。

## 1. 架构与核心链路

```text
OpenAICompatibleModelAdapter (独占供应商私有字段编解码)
  ├─ 入站解码：reasoning_content → canonical reasoning delta（不进普通 Conversation SSE）
  └─ 出站编码：含 Tool Call 的历史 round 回传原生 reasoning_content；无 Tool Call 最终轮不回传

RunRepository (ModelTranscriptItem 生命周期)
  ├─ 进行中：写入 active checkpoint
  ├─ completed：完整闭合提交 → Session 长期 transcript + ContextCompactionState
  ├─ cancelled / 有进展 failed：closeOrRollbackActiveTranscript() → 保留已完成工具链与 partial text，补齐合成 tool_result 后提交
  └─ 零进展 failed / 重启 RUN_INTERRUPTED：清理 active transcript（注：interruptRuns 路径暂未传 partialAssistantText）
```

- **核心模块**：`apps/api/src/model/openai-compatible-model.adapter.ts`、`apps/api/src/runs/run.repository.ts`、`apps/api/prisma/schema.prisma`（`ModelTranscriptItem`）。

## 2. 关键契约与硬参数

| 项 | 现网契约 | 说明 |
| --- | --- | --- |
| **推理档位** | `off` \| `low` \| `high` \| `max` | Create Run 时冻结并纳入 `idempotencyKey` payload hash；Public Config 下发支持列表 |
| **`off` 档语义** | 仅关闭本轮新 reasoning 生成，**不删除**历史 Tool Call 仍需回放的 `reasoning_content` | 避免工具链断链报 400 |
| **模型兼容校验** | 仅对含原生 reasoning 的 Tool Call 单元校验 `provider` + `reasoningFormat` | 普通无 Tool Call 最终回答可跨模型复用 |
| **长度截断保护** | 高推理耗尽输出仅产 reasoning 无最终正文时明确报错 | 禁止将 raw reasoning 自动提升为最终回答 |
| **Session 删除** | 级联清理全部 `ModelTranscriptItem` | `session_id` 为唯一归属与清理边界 |

## 3. 关键工程取舍与边界坑点

1. **为什么只对 Tool Call 轮回放 reasoning**：DeepSeek 协议要求带 Tool Call 的 assistant round 在后续推理中必须附带原 `reasoning_content`（否则 400），但无 Tool Call 的最终回答附带 reasoning 只会浪费大量上下文并扩大暴露面。
2. **为什么异常终态要补齐合成闭合项**：若中断时已有 `tool_call` 发出但尚未产生 `tool_result`，直接提交会破坏配对约束导致下轮 400；`closeOrRollbackActiveTranscript` 自动补齐合成中断 `tool_result` 与部分正文（不携带半截 reasoning），兼顾协议安全与连续对话体验。

## 4. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **断代升级**<br>2026-08 | 从 `Message` 正文重建上下文，丢失推理字段 | DeepSeek Thinking + Tool Calling 多轮必报 400 | 新增 `ModelTranscriptItem` 表 + Adapter 选择性回放 | 彻底解决多轮工具调用协议报错 |
| **中断续传**<br>2026-12 | `cancelled` / `failed` 一律删除 active transcript | 用户停止 Run 后追问“继续”，模型完全失忆 | `closeOrRollbackActiveTranscript` 闭合提交已完成工具链与 partial text（`4f4ee9b`） | 停止或中途失败后追问可无缝延续 |

## 5. 配置与测试入口

- **单测**：`apps/api/test/unit/model/openai-compatible-model.adapter.spec.ts`、`apps/api/test/unit/runs/run.repository.spec.ts`。
