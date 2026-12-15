# Project Structure / Module Boundary

> 文档状态：权威工程结构（2026-12-15 按当前主干代码全量同步）。

## 1. 固定技术栈

```text
Package manager     pnpm workspace
Web                 React + Vite + TypeScript + Tailwind / shadcn/ui
Mobile (Native)     Android (Compose) / iOS (SwiftUI) / HarmonyOS (ArkTS) + KMP mobile-core
API                 NestJS
ORM/Migrations      Prisma
Database            PostgreSQL (+ pgvector)
Artifact / Media    本地文件系统（artifacts/）+ 生产腾讯云 COS（file-storage/）
Model client        OpenAI official SDK（Chat Completions & Responses API）
Observability       OpenTelemetry + Arize Phoenix（tracing/）+ nestjs-pino
Testing             Vitest (unit / contract / integration) + Gradle jvmTest + xcodebuild
```

NestJS 负责 transport、configuration、dependency injection 和 module assembly。领域协议与跨端共享逻辑抽离在 `packages/*` 中，不依赖 Nest decorator、Prisma generated type 或 HTTP DTO。

## 2. Monorepo

```text
hello-harness-agent/
  apps/
    api/                    # NestJS API + modular Agent backend
    web/                    # React + Vite 桌面/移动端 Web 工作台
    android/                # Native Mobile Agent（Compose，docs/43 / docs/49）
    ios/                    # Native Mobile Agent（SwiftUI，docs/43）
    harmony/                # HarmonyOS NEXT（ArkTS 自研引擎，docs/43）
  packages/
    agent-client/           # Web/TS 共享 API + SSE 客户端
    agent-conversation/     # Web/TS 共享 Run/Conversation 归约
    agent-projection/       # 共享对话/工具投影计算
    agent-protocol/         # 唯一跨模块 Zod schema / TypeScript 协议来源（v0.19.0）
    agent-run-state/        # Run 生命周期与前端状态机辅助
    agent-testkit/          # 确定性测试辅助（当前导出见 src/index.ts）
    agent-ui-types/         # 前端 UI 共享类型（含 WorkspaceView 双 Tab）
    ai-ppt/                 # AI PPT v2 双路径导出、主题、SVG 图表与视觉审计
    bundled-skills/         # 预置 Skill 包（含 skills/ai-ppt-html/）
    deepseek-v3-tokenizer/  # 本地 DeepSeek V3 tokenizer 资产与估算器
    mobile-contract/        # Preview fixture（18 场景）、markdown-golden 与 Gate A 校验脚本
    mobile-core/            # KMP 共享层（core-api/core-auth/core-data/core-engine/core-test）
  deploy/                   # 生产部署、systemd 服务与冒烟脚本
  dev/                      # 本地依赖编排（opensandbox-local、phoenix-local 等）
  docs/                     # 架构、能力模块与研发状态文档
  qa/                       # QA 回归测试与辅助资产
  artifacts/                # 本地开发 Artifact 与媒体缓存根目录（.gitignore）
  scripts/                  # 本地启动、DB 初始化、PPT E2E、Phase B 对拍脚本
  package.json
  pnpm-workspace.yaml
  tsconfig.base.json
```

## 3. Canonical Protocol

```text
packages/agent-protocol/src/
  auth/
  common/                   # 常量（工具名、错误码、协议限额）、基础 schema
  files/
  mcp/
  memory/
  presentation/
  sandbox/
  sessions/
  tools/
  web-fetch/
  index.ts                  # PROTOCOL_VERSION = '0.19.0'
```

约束：
- type 和 runtime validator 来自同一份 canonical 定义。
- Web/API/packages 只消费导出；protocol package 不依赖 React、NestJS、Prisma、OpenAI SDK 或数据库。

## 4. API 目录（NestJS 扁平功能模块）

```text
apps/api/src/
  main.ts
  app.module.ts
  agent-runtime/            # RunExecutor、AgentRuntimeService、ToolBatchScheduler、PlanHandler、ToolTurnBudget
  artifacts/                # ArtifactsController、PublicArtifactSharesController、html-to-pptx、ppt-visual-critic、zip-builder
  auth/                     # AuthController、AdminController、AuthService、AliyunSmsAuthService、AuthGuard、AdminGuard
  bootstrap/                # env.schema、env.constants、logging
  chat/                     # ChatService（streamPrepared）、SSE 编排
  context-engineering/      # ContextEngineeringService（裁剪、128k 步进折叠、160k 增量压缩、85% 预压缩）
  database/                 # PrismaService
  file-storage/             # 本地文件系统与腾讯云 COS 存储适配
  files/                    # FilesController、FilesService、FileProcessingService、html-upload.normalizer、artifact-html-preview.constants
  health/                   # HealthController、HealthService（/healthz、/readyz）
  image-search/             # ImageSearchService（Pexels/Pixabay/Bocha）、ImageMediaCacheService、ImageMediaController
  mcp/                      # McpAdminController、McpToolCatalog、McpToolExecutor、凭证加密
  memory/                   # MemoryController、MemoryRetrieverService、MemoryEmbeddingService、MemoryRepository
  model/                    # PublicModelConfigController、model-catalog.ts、OpenAICompatibleModelAdapter（Chat + Responses API）
  persistence/              # Message / Session 持久化辅助
  projection/               # ResearchProjectionCollector、RunProjectionArchiver
  run-storage/              # AgentRunToolOutput 对象存储归档与 metadata 迁移工具
  runs/                     # RunsController、RunRepository、RunCommandService、ActiveRunRegistry、RunEventHub
  sandbox/                  # SandboxManagerService、OpenSandboxProvider、BashCommandPolicyService、SandboxJobService 等
  search/                   # SearchService（Bocha / Serper）
  sessions/                 # SessionsController、SessionsService、标题生成
  shared/                   # 通用错误与工具函数
  skills/                   # SkillsController、SkillRegistryService
  stream/                   # SSE writer 与流式事件辅助
  tools/                    # Builtin tools（web_search/web_fetch/image_search/read_file/search_file/create_file/create_report/ppt_export/bash/job_*/skills.*/memory_write/mcp_add_server）+ tool-exposure/
  tracing/                  # TracingModule、TracingService、tracing.sanitize（OTel + Phoenix）
  usage/                    # UsageController、UsageService（TokenUsageRecord）
  web-fetch/                # WebFetchService、CrawleeWebContentFetcher（已切 Node 原生 fetch）、PdfContentExtractor、LRU Cache
```

## 5. Prisma 边界

```text
Prisma model / generated client (apps/api/prisma/schema.prisma)
  -> repository / service implementation
  -> domain record
  -> Runtime / Context / Tooling
```

- Controller 不直接写复杂数据库事务；业务数据分层见 [42-agent-data-persistence-and-cutover.md](./42-agent-data-persistence-and-cutover.md)（`Message` 轻量记录、`AgentRun`、`AgentRunDetail`、`AgentRunToolOutput`）。

## 6. Model Adapter 与配置入口

Secrets 与开关位于 `.env`（详见根目录 `.env.example` 与 `apps/api/src/bootstrap/env.schema.ts`）。非敏感模型清单、Endpoint、`contextWindow`、`compactionTriggerTokens`、`api`（`'chat_completions' | 'responses'`）及 `supportsNativeToolSearch` 等能力集中在：

- `apps/api/src/model/model-catalog.ts`
- `apps/api/src/model/openai-compatible-model.adapter.ts`

## 7. Artifact & Media Storage

- **本地开发**：默认写入 `artifacts/`（由 `ARTIFACT_ROOT` 控制），图片缓存写入 `<ARTIFACT_ROOT>/media-cache/images/`。
- **生产环境**：接入腾讯云 COS（`apps/api/src/file-storage/`），大工具输出与上传/生成文件通过对象存储签名 URL 或同源代理读写。

## 8. Web 目录

```text
apps/web/src/
  main.tsx
  app.tsx
  theme.ts / theme.css
  api/                      # HTTP/SSE 客户端封装
  assets/
  components/
    ai-elements/            # artifact, attachments, chain-of-thought, confirmation, conversation, message, prompt-input, reasoning, terminal 等
    ui/                     # shadcn/ui 基础组件（dialog, resizable, slider, json-viewer, toast 等）
    markdown-content.tsx
  design-system/
  features/
    auth/                   # 登录弹窗、账号信息、错误文案
    agent/
      components/           # workbench-views, agent-split-layout, deliverable-document-preview, artifact-share-dialog, settings-dialog, memory/usage/mcp 设置页, ppt-template-gallery 等
      composer/             # Lexical Composer、@skill 提及、附件上传
      config/               # ui.constants.ts 等文案与 UI 配置
      elements/
      fixtures/             # /agent/preview 开发态调试场景
      hooks/                # split layout、runs、pending inputs 等 hooks
      model/                # 前端状态与投影辅助
  lib/
  styles/
  test/
```

## 9. Testkit

```text
packages/agent-testkit/src/
  index.ts                  # 统一导出确定性测试辅助
```

## 10. 本地启动契约

```text
cp .env.example .env
pnpm install
pnpm setup                  # 初始化本地 PostgreSQL 与 Prisma migrate
pnpm dev                    # 并行启动 Web 与 API
```

默认开发地址：

```text
Web          http://127.0.0.1:4317/agent
API          http://127.0.0.1:4318
PostgreSQL   127.0.0.1:5432
```

`readyz`（`GET /api/readyz`）检查 PostgreSQL 与 Artifact 存储路径就绪状态。

## 11. 最终边界

```text
Nest owns transport, DI and module assembly.
Prisma owns database access implementation.
Protocol owns schemas (packages/agent-protocol).
Runtime owns control flow & tool turn budgets.
Context Engineering owns compilation, trimming, collapse & compaction.
Tooling owns provider execution & tool exposure.
State owns durable facts (Message / AgentRun / AgentRunDetail / AgentRunToolOutput).
Web & Native Mobile own user experience through shared projections.
```
