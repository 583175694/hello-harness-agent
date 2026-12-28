# 59. Project Workspace（项目工作空间）技术设计

> **定位**：定义通用 Agent 的项目工作空间（Project Workspace）架构、数据模型、上下文注入边界、归档与级联删除策略及前后端契约；用于解决长期项目冷启动与跨项目口径混用问题。当前为设计基线（待实施）。

---

## 一、定位与核心边界

在现有 `User → Session` 层级之间引入 `Project` 作为持久化上下文容器，将**项目指令（Instructions）**、**项目文件（Files）**、**归属会话（Sessions）**与**项目产出物（Artifacts / Reports）**组织在同一工作空间下。

```text
User
  └── Project (name, description, instructions, isArchived)
        ├── File (projectId != null, sessionId == null)  ── 项目参考资料（只读共享）
        └── Session (projectId != null)
              ├── Message / AgentRun / Transcript
              ├── File (sessionId != null, projectId == null)  ── 会话内文件
              └── ArtifactSeries / Artifact / Report  ── 可聚合至项目主页 & 沉淀为项目资料
```

### 本期明确不做
- **多人协作与团队共享**：当前保持单用户所有权隔离（`project.userId === currentUser.id`）。
- **项目内跨会话原始聊天记录全量互读**：同项目下的会话共享「项目指令 + 项目文件」，不互相注入对方的原始聊天记录，避免上下文膨胀与干扰。
- **独立向量 RAG 引擎**：项目文件直接复用现有 C1 文件解析管道（[30-c1-file-multimodal-foundation.md](./30-c1-file-multimodal-foundation.md)）与 `read_file` / `search_file` 按需读取。
- **C7 Memory 作用域隔离**：本期不修改 `MemoryRecord` 与 C7 User Memory 链路（[41-c7-user-memory.md](./41-c7-user-memory.md)），Memory 专项优化留待后续独立演进。

---

## 二、数据模型设计（`apps/api/prisma/schema.prisma`）

### 2.1 新增 `Project` 模型

```prisma
model Project {
  id           String    @id
  userId       String    @map("user_id")
  name         String
  description  String    @default("")
  instructions String    @default("")
  icon         String?
  color        String?
  isArchived   Boolean   @default(false) @map("is_archived")
  createdAt    DateTime  @default(now()) @map("created_at")
  updatedAt    DateTime  @updatedAt @map("updated_at")

  user     User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  sessions Session[]
  files    File[]

  @@index([userId, isArchived, updatedAt(sort: Desc)])
  @@map("projects")
}
```

### 2.2 现有模型增量改造

1. **`Session` 新增可选 `projectId`**：
   - `projectId String? @map("project_id")`
   - `project Project? @relation(fields: [projectId], references: [id], onDelete: Cascade)`
   - 新增索引：`@@index([userId, projectId, updatedAt(sort: Desc)])`
2. **`File` 支持项目级挂载（互斥归属）**：
   - 将 `File.sessionId` 由必填改为可选 `String?`，新增 `projectId String? @map("project_id")` 与 `project Project? @relation(fields: [projectId], references: [id], onDelete: Cascade)`。
   - 新增索引：`@@index([projectId, status])`；原 `@@unique([sessionId, id])` 在 PostgreSQL 下允许 `sessionId` 为 `NULL` 多行共存。
   - 在 Prisma migration 中显式添加互斥 `CHECK` 约束，防止出现既无会话又无项目、或同时归属两者的脏数据：
     ```sql
     ALTER TABLE files ADD CONSTRAINT files_scope_xor_check
       CHECK ((session_id IS NOT NULL AND project_id IS NULL)
           OR (session_id IS NULL AND project_id IS NOT NULL));
     ```
   - **对象存储路径兼容**：`storage.ts` 扩展支持 `scope: { kind: 'session'; sessionId: string } | { kind: 'project'; projectId: string }`，项目文件落盘至 `projects/<projectId>/<fileId>/...`，100% 复用现有 `FileProcessingService`（PDF/DOCX/XLSX/PPTX/HTML/MD/CSV/JSON/Image 解析、COS 规范化正文、`overview`、`lineCount`）。
3. **`MemoryRecord` 本期不修改**。

---

## 三、归档、级联删除与会话迁移策略

对齐 ChatGPT Projects 与 Claude Projects 的产品心智：

| 操作 | 行为与约束 |
| --- | --- |
| **归档项目** | 仅设置 `isArchived = true`，从默认侧边栏折叠隐藏；随时可恢复，不删除任何会话与文件。 |
| **删除项目** | 前端强二次确认，明确提示将永久删除该项目下的全部会话、项目指令与项目文件。 |
| **删除前置与清理** | `ProjectsService.deleteProject()` 先检查该项目下是否存在 `queued` / `running` / `cancel_requested` 状态的 `AgentRun`（存在则拒绝删除并提示先停止任务）；随后清理项目级及旗下各会话的 COS 对象与存活的 OpenSandbox 实例；最后在 DB 事务中级联删除 `Project`。 |
| **会话自由移入/移出** | 因为本期未引入强隔离记忆模式，普通会话与项目之间支持随时自由移入（设置 `session.projectId`）或移出（置为 `null`），移入后立即继承该项目的指令与文件上下文。 |

---

## 四、后端核心模块与上下文编排（`apps/api`）

### 4.1 新增 `ProjectsModule`（`apps/api/src/projects/`）

- 组成：`projects.module.ts`、`projects.controller.ts`、`projects.service.ts`、`projects.repository.ts`。
- 核心职责：
  - 项目 CRUD、归档/恢复、指令编辑（`instructions` 上限 8,000 字符）；
  - 项目内新建会话、普通会话移入/移出项目；
  - 项目文件上传、列表、状态查询、删除（单项目文件上限 50 个，单文件限制沿用 C1）；
  - **保存到项目资料**：将某次会话内的文件或产出物复制为项目级 `File`（复制对象存储至 `projects/<projectId>/<newFileId>/...`），确保后续删除原会话不影响项目资料；
  - **项目产出物聚合**：聚合查询该项目下所有 `Session` 关联的 `ArtifactSeries` / `Report`，按更新时间倒序返回。

### 4.2 文件权限与沙箱联动

1. **`FilesService` 只读工具鉴权扩展**（[files.service.ts](../apps/api/src/files/files.service.ts)）：
   - `read_file` / `search_file` 原先仅校验 `file.sessionId === currentSessionId`。
   - 扩展后：当会话归属某个 `projectId` 时，允许读取满足以下任一条件的文件（且强校验 `file.userId === currentUserId`）：
     - `file.sessionId === currentSessionId`（本会话文件）；
     - `file.projectId === currentSession.projectId && file.status === 'ready'`（所属项目资料，只读）。
   - 严禁跨用户、跨项目读取；非本会话且非所属项目的文件一律拒绝。
2. **`SandboxWorkspaceService` 沙箱只读挂载**：
   - 项目内会话调用 `bash` 时，除 stage 本会话文件到 `/workspace/inputs/` 外，将所属项目的 `ready` 文件（受总大小上限 50MB 保护）只读 stage 到 `/workspace/project/`，供脚本直接处理项目表格或模板。

### 4.3 `ContextEngineeringService` 前缀注入（[context-engineering.service.ts](../apps/api/src/context-engineering/context-engineering.service.ts)）

1. **扩展 `ContextCompileInput`**（[context-engineering.types.ts](../apps/api/src/context-engineering/context-engineering.types.ts)）：

   ```ts
   export type ProjectContextInput = {
     projectId: string;
     name: string;
     instructions?: string;
     files: ReadonlyArray<{
       fileId: string;
       fileName: string;
       fileKind: string;
       size: number;
       lineCount?: number | null;
       pageCount?: number | null;
     }>;
   };
   ```

2. **`buildSystemPrefix()` 稳定前缀顺序**：

   ```text
   1. baseSystem             （全局静态）
   2. mcpInstructions        （Run 内固定）
   3. <skill_catalog>        （全局静态）
   4. <project_context>      （新增：项目级稳定前缀，按 fileId 字典序固定排列）
        ├─ <project_instructions>（用户手动配置，上限 8,000 字符）</project_instructions>
        └─ <project_files>（仅元数据清单：fileId/fileName/fileKind/size/lineCount/pageCount + 按需调用 read_file/search_file 提示）</project_files>
   5. <user_memory>          （每轮动态召回，必须放在末尾）
   ```

   - **KV-Cache 保护**：`<project_context>` 在同一项目会话的整个生命周期内高度稳定，放在动态召回的 `<user_memory>` 之前，且文件清单按 `fileId` 字典序固定输出，避免破坏 DeepSeek 前缀缓存命中率。
   - **Token 预算控制**：`<project_files>` 仅注入元数据清单，不注入文件正文；模型需要时按需调用 `read_file` / `search_file`。

---

## 五、协议与 REST API 契约（`packages/agent-protocol`）

在 `packages/agent-protocol/src/projects/` 新增 canonical Zod schema 并从根入口导出；同步在 `Session` 相关 DTO 中补充 `projectId: z.string().nullable().optional()`。

| Method & Path | 说明 |
| --- | --- |
| `GET /api/agent/projects` | 列出当前用户的项目（含会话数、文件数、更新时间；支持 `?archived=true`） |
| `POST /api/agent/projects` | 创建项目（`name`, `description?`, `instructions?`, `icon?`, `color?`） |
| `GET /api/agent/projects/:projectId` | 获取项目详情（基本信息 + 文件列表 + 会话列表 + 产出物汇总） |
| `PATCH /api/agent/projects/:projectId` | 更新项目名称、描述、指令、图标颜色或归档状态 |
| `DELETE /api/agent/projects/:projectId` | 删除项目（校验无活跃 Run → 清理 COS 与沙箱 → 级联删除） |
| `POST /api/agent/projects/:projectId/sessions` | 在项目内直接新建会话 |
| `POST /api/agent/sessions/:sessionId/project` | 将会话移入或移出项目（body: `{ projectId: string \| null }`） |
| `POST /api/agent/projects/:projectId/files` | 上传项目级参考文件（复用 multipart + 异步解析管线） |
| `DELETE /api/agent/projects/:projectId/files/:fileId` | 删除项目文件（同步清理 COS） |
| `POST /api/agent/projects/:projectId/files/from-session` | 将会话文件/产物复制沉淀为项目资料 |
| `GET /api/agent/projects/:projectId/artifacts` | 聚合查询该项目下所有会话的最新 Artifact / Report |

---

## 六、Web 前端交互设计（`apps/web`）

1. **左侧边栏（Sidebar）**：
   - 在「新建对话」下方新增 **「项目」分组**（支持展开/折叠、项目列表、`+ 新建项目` 入口、以及查看已归档项目入口）。
   - 普通会话列表默认仅展示 `projectId === null` 的会话，避免与项目内会话重复；会话操作菜单增加「移入项目 / 移出项目」。
2. **项目主页（`/agent?project=:projectId`）**：
   - **顶部 Header**：项目图标与标题、`编辑项目指令` 弹窗/抽屉、归档与删除项目菜单（删除需强二次确认）。
   - **主区域**：项目专属 Composer（复用现有输入框，发送后自动在当前项目下创建新会话）+ 该项目下的历史会话列表。
   - **资产面板（Tabs）**：
     - **项目文件**：拖拽上传、解析状态（`processing`/`ready`/`failed`）、预览与删除；
     - **项目产出物**：聚合展示该项目各会话生成的报告、PPT 与文件交付物，支持直接预览或下载。
3. **项目内对话页（`/agent?sessionId=...`）**：
   - 顶部增加 **Project 面包屑/徽标**（点击返回项目主页；点击查看弹层可透明展示当前生效的「项目指令 + 项目文件清单」）。
   - Workbench 交付物卡片增加「保存到项目资料」快捷操作。

---

## 七、分阶段实施计划与验收标准

### Phase 1：核心可用闭环
1. **Schema & Migration**：新增 `Project` 表、`Session.projectId`、`File.projectId`（`sessionId` 可空 + `files_scope_xor_check` 约束）。
2. **后端核心**：`ProjectsModule` CRUD + 项目文件上传/解析/删除 + `FilesService` 跨项目只读鉴权 + `ContextEngineeringService` `<project_context>` 稳定前缀注入。
3. **协议与前端**：`packages/agent-protocol` 新增 projects 契约 + 侧边栏「项目」分组 + 项目主页（指令编辑、项目文件管理、项目内发起对话）+ 对话页项目徽标。
4. **验收标准**：在项目 A 上传参考文件并配置固定输出格式指令 → 新开两个会话均无需重新上传即可通过 `read_file`/`search_file` 读取并遵循指令；普通会话与项目 B 无法读取项目 A 文件。

### Phase 2：资产流转、沙箱联动与完备清理
1. **会话与资产流转**：会话自由移入/移出项目、项目产出物聚合视图、「保存到项目资料」复制链路。
2. **沙箱与资源清理**：`SandboxWorkspaceService` 挂载 `/workspace/project/`；`ProjectsService.deleteProject()` 完整的活跃 Run 检查、COS 与 OpenSandbox 清理及事务级联删除；项目归档/恢复。
3. **集成测试**：补齐 API 集成测试，验证跨用户/跨项目文件隔离、互斥 `CHECK` 约束、以及级联删除清理完整性。

### 后续演进预留
- 待 C7 User Memory 专项优化启动时，可按需在 `Project` 与 `MemoryRecord` 上扩展 `memoryScope`（`default` / `project_only`）与项目级记忆隔离，当前 Schema 与前缀结构均已预留扩展空间。
