# C4 MCP Client（Host 外部工具生态接入）

> **定位**：在可信 Host 侧接入外部 Streamable HTTP MCP Server，提供 DB 加密配置、Run 级目录冻结与 K3.2 审批护栏；**不包含** stdio 子进程 MCP、OAuth 或应用商店（C9）。工具按需暴露与 `tool_search` 由 [39-k5-context-engineering.md](./03-context-engineering.md) 承担。

## 1. 架构与核心链路

```text
Admin/Settings (HTTP) ──> McpAdminController ──> DB (McpServerConfig + AES-GCM mcp_server_secrets)
                                                    │
mcp_add_server (对话内自然语言添加) ────────────────┘  (SSRF/HTTPS 校验 + reconcile)
                                                    ▼
                                            McpToolCatalog (全局连接池 + generation 计数)
                                                    │
Run 创建时 Latch ──> ToolExposureService (deferred_search, directCap=0)
                        ├─> 模型通过 tool_search 按需召回 (原生 Responses / Host BM25)
                        └─> 模型调用 mcp__<serverName>__<rawName> → McpToolExecutor (校验 generation + K3.2 审批)
```

- **核心模块**：`apps/api/src/mcp/{mcp-admin.controller,mcp-tool-catalog,mcp-tool-executor}.ts`、`apps/api/src/tools/{mcp-add-server,mcp-resource}.tools.ts`、`apps/api/src/tools/tool-exposure/*`。

## 2. 关键契约与硬参数

### 2.1 命名、快照与 Generation 护栏

- **双名分离**：模型可见名为 `mcp__<serverName>__<rawName>`；`McpToolExecutor` 通过闭包保存的原始 `rawName` 调用远端 MCP SDK，不反向解析字符串。
- **Run 级 Latch 与 Stale 护栏**：Run 启动时冻结 `catalogGeneration` 与工具暴露快照；若执行期间用户修改了 MCP 配置导致 generation 变化，调用返回 **`mcpCatalogStale`** 错误，避免同一 Run 混用新旧 schema。
- **凭证加密**：`secrets[]`（`header` \| `env` \| `bearer`）依赖 `HARNESS_SECRETS_MASTER_KEY` 进行 AES-GCM 加密落库，API 响应永不返回明文。

### 2.2 Resources、白名单与工具暴露

| 能力 | 现网契约 / 路由 | 说明 |
| --- | --- | --- |
| **Admin CRUD** | `GET/POST/PUT/PATCH/DELETE /api/agent/mcp/servers`、`POST .../test`、`GET /api/agent/mcp/icon` | 保存后同步 `reconcile`；`test` 仅探测不落库；`enabledTools` 白名单内工具 **强制 Direct** |
| **Resources 三工具** | `list_mcp_resources` / `list_mcp_resource_templates` / `read_mcp_resource` | 不注册为 `mcp__*`，按 `serverName` 按需读取 |
| **对话内添加** | `mcp_add_server` | 用户粘贴 JSON/CLI/文本，模型提取后由 Host 做 HTTPS/SSRF 校验并加密入库 |
| **工具投影** | Chat SSE 使用合成 `external_tool`（`subKind: 'mcp'`） | `publicName` 放入 payload，`tool.completed.result` 仅传摘要，不进 `web_search` 来源 |
| **按需暴露** | 交由 K5-B `ToolExposureService` | 默认 `deferred_search`（`directCap=0`），`deepseek-flash` 走 Responses API 原生 `tool_search` |

## 3. 关键工程取舍与边界坑点

1. **为什么 MCP 必须留在 Host 而非 Sandbox**：业务 MCP 往往携带高权限凭证（行情、内部 API），留在可信 Host 可统一走 `HARNESS_SECRETS_MASTER_KEY` 加密、SSRF 校验与 K3.2 审批，不把密钥放进容器环境变量。
2. **连接复用与失败不闪断**：`reconcile` 时若 transport 与 secret 指纹未变则复用连接；`listTools` 临时失败时保留上一代已发布工具列表，不闪断线上可用工具；非 `required` 的慢 Server 超时后自动省略。

## 4. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **C4-A / B**<br>2026-09 | 基础 HTTP MCP + 全量进 `tools[]` | `tushareMcp` 等大 Server 含 200+ 工具撑爆首轮 token（110k+） | 先加 `enabledTools` 人工白名单 + `instructions` 进 CE + Resource 三工具 | 缓解大 Server 膨胀并分离 Resource |
| **C4-C**<br>2026-09 | 只能在 Settings 表单手工填 Server | 用户复制一段 JSON/CLI 命令行配置成本高 | 新增 `mcp_add_server` 工具由模型识别并校验入库 | 对话内一键接入新 MCP |
| **K5-B + 原生**<br>2026-10 ~ 12 | 静态切分 `directCap=32` / 全量暴露 | 首轮 `tools[]` 仍大且触发缓存失效 | 切为 `deferred_search`（`directCap=0`）+ Responses API 原生 `tool_search` | 首轮 `promptTokens` 降 71%，Cache 命中升至 92% |

## 5. 配置与测试入口

- **环境变量**：`HARNESS_SECRETS_MASTER_KEY`（32 字节密钥）。
- **测试**：`apps/api/test/unit/mcp/`、`apps/api/test/integration/`（`mcp-admin`）。
