# API / Protocol（现网 HTTP 与 SSE 总契约）

> **定位**：汇总当前 NestJS API 全量路由表、错误信封、Public Config、幂等性与协议版本规范（`packages/agent-protocol` `v0.19.0`）。SSE 重连与状态机细节见 [26](./26-connection-durable-agent-loop.md) 与 [28](./28-release-control-and-hardening.md)。

## 1. 认证与通用规范

- **鉴权**：除 `@Public()` 路由外，全局受 `AuthGuard`（`harness_session` Cookie）保护，解析为 `RequestUser`（`user` \| `admin`），详见 [54-auth-and-admin.md](./54-auth-and-admin.md)。
- **错误信封**：`{ error: { code, message, retryable, requestId, details? } }`，严禁泄露 API Key、provider raw payload、system prompt 或 stack trace。
- **幂等性**：`Create Run` 的 `idempotencyKey` payload hash 覆盖 `content + reasoningEffort + run profile`；同 key 同 payload 返回原 Run，同 key 不同 payload 返回 `409 Conflict`。

## 2. 现网全量路由表（对照 Controllers）

| 模块 | 路由 | 权限 / 说明 |
| --- | --- | --- |
| **Health** | `GET /healthz`, `GET /readyz` | `@Public()`；`readyz` 检查 DB 与 Artifact 存储 |
| **Auth / Admin** | `POST /api/auth/{email\|phone}/{send-code,verify}` (`@Public()`)<br>`GET /api/auth/me`, `POST /api/auth/logout`, `POST /api/auth/bind/{email\|phone}`<br>`POST /api/admin/users/:userId/{suspend,unsuspend}` | `AdminGuard` |
| **Config / Skills** | `GET /api/agent/config/public`, `GET /api/skills` | — |
| **Sessions** | `POST/GET /api/agent/sessions`, `GET /api/agent/sessions/search`<br>`GET/PATCH/DELETE /api/agent/sessions/:sessionId`<br>`POST /api/agent/sessions/:sessionId/title/generate`<br>`POST/DELETE /api/agent/sessions/:sessionId/messages/:messageId/feedback` | 含点赞/点踩 Feedback |
| **Runs & Control** | `POST /api/agent/sessions/:sessionId/runs`, `POST .../messages/:messageId/regenerate`<br>`GET /api/agent/runs/:runId`, `GET .../detail`, `GET .../events` (SSE)<br>`GET /api/agent/runs/:runId/tools/:toolCallId/{output-url,content}`<br>`POST /api/agent/runs/:runId/{cancel,commands}` (`cancel\|pause\|resume\|respond\|approve\|reject`) | `output-url` 返回 COS 短期签名 URL |
| **Pending Inputs** | `POST/GET /api/agent/sessions/:sessionId/pending-inputs`, `POST .../resume`<br>`POST /api/agent/pending-inputs/:inputId/{send,steer,cancel,follow-up}` | Steer 与 Follow-up 队列 |
| **Files (C1)** | `POST /api/agent/sessions/:sessionId/files`, `GET/DELETE /api/agent/files/:fileId`<br>`POST /api/agent/files/:fileId/retry`, `GET .../preview`, `GET .../content/:variant` | — |
| **Artifacts (C2)** | `GET/DELETE /api/agent/artifacts/:artifactId`, `GET .../preview`, `GET .../download`<br>`POST /api/agent/artifacts/:artifactId/{restore,export-pptx}`<br>`GET /api/agent/artifacts/series/:seriesId`, `GET .../sessions/:sessionId/bundle`<br>`GET/DELETE /api/agent/artifacts/reports/:reportId`, `GET .../artifacts/:artifactId/report`<br>`GET/POST/DELETE /api/agent/artifacts/:artifactId/share`<br>`GET /api/public/shares/:token`, `GET /api/public/shares/:token/content` (`@Public()`) | 公开分享响应头带 opaque origin CSP |
| **Media Cache** | `GET /api/media/images/:fileName` | `@Public()`；同源图片缓存 |
| **MCP Admin (C4)** | `GET/POST /api/agent/mcp/servers`, `PUT/PATCH/DELETE .../servers/:id`, `POST .../test`, `GET .../icon` | `HARNESS_SECRETS_MASTER_KEY` 加密凭证 |
| **Memory (C7)** | `GET/POST /api/agent/memories`, `PATCH/DELETE .../memories/:id`, `GET/PATCH /api/agent/memory-settings` | `allowAgentWrite` 单开关统一控制读写 |
| **Usage** | `GET /api/usage/me`, `GET /api/admin/usage/{summary,users/:userId}` | Admin 接口受 `AdminGuard` 保护 |

## 3. Public Config 结构（`GET /api/agent/config/public`）

```ts
type PublicConfig = {
  defaultModel: string;
  capabilities: { memoryRead: boolean; memoryWrite: boolean };
  models: Array<{
    id: string;
    label: string;
    supportsVision: boolean;
    reasoning: { supported: boolean; levels: Array<'off' | 'low' | 'high' | 'max'>; default: string };
  }>;
};
```

## 4. 演进链路（来时路）

| 阶段 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **协议演进**<br>2026-08 ~ 12 | `v0.5.0`、`/chat/stream`、草案 `/clarification`/`/steer`/`/workbench` | SSE 与请求绑定无法断线恢复；大量新模块路由未纳入总表 | 升级 `v0.19.0`；统一 `/runs/:runId/commands`、`/pending-inputs/*`、`/detail` 及 Auth/Usage/Share/Media 路由 | 契约前后端严格对齐，消除死链端点 |

## 5. 测试入口

- **协议校验**：`packages/agent-protocol` 单测与 `apps/api/test/integration/app.integration.spec.ts`。
