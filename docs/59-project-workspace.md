# 59. Project Workspace（项目工作空间）技术设计

> **状态：Phase 1 与 Phase 2 已实现（分支 `feat/project-workspace`，尚未部署生产）。** Phase 3A 已提交，Phase 3B 首版已实现，未部署生产，见[路线图](#九chatgpt-projects-对照与路线图)、[资料与交互](#十phase-3a资料与交互设计)、[项目记忆范围与自动复用](#十一phase-3b项目记忆范围与自动复用)及[通用检索设计](./60-history-file-retrieval.md)。运行项目功能前需通过 `pnpm db -- update` 应用 `20261228190000_project_workspace`、`20261229120000_project_lifecycle`、`20261229180000_project_memory` 和 `20261229190000_retrieval_defaults` 四份迁移并重新生成 Prisma Client。项目上下文预算可通过 `PROJECT_CONTEXT_TOKEN_BUDGET` 调整，默认 8,192 Token，另受模型预算限制。

## 一、产品目标与边界

下文第一至八节记录 Phase 1–2 的边界。Phase 3B 上线后，跨会话引用、记忆设置及附件正文授权按第十一节执行，旧项目保留原行为直至用户选择新模式。

Project 让用户在多个独立会话中复用同一套业务口径和资料。用户配置一次研究框架、上传参考报告后，新会话就能按该框架开展工作。若某次讨论修正了增长率假设，用户需要将修订结论写入项目指令，或在第二阶段将成果保存为项目资料，后续会话才有明确的复用依据。

| 层级 | 负责什么 | 新建项目会话时如何使用 |
| --- | --- | --- |
| User | 所有权、通用偏好、C7 用户记忆 | 按项目开关和用户设置决定是否召回 |
| Project | 名称、项目指令、只读资料、会话分组 | 注入指令及可用资料目录，正文按需读取 |
| Session | 当前任务、聊天历史、压缩摘要、会话附件、执行环境 | 只加载本会话历史 |
| Artifact / Report | 会话产出及其版本 | 在项目页聚合，用户主动保存后成为独立资料 |

普通会话继续存在，`Session.projectId = null`。项目及其会话、文件必须属于同一用户。**项目隔离指对资源新访问的限制**。已进入历史、摘要、下载副本或已分享产物的内容不会因移动会话或删除源文件而自动消失。界面必须说明这一点。

第一、二阶段不做多人协作、跨会话原始历史自动召回、自动维护项目进度、独立向量 RAG 或项目级记忆库。先复用 [C1 文件能力](./30-c1-file-multimodal-foundation.md)、[C2 产物](./31-c2-artifact-and-report-generation.md)、[C3 沙箱](./33-c3-agent-sandbox-cloud-execution.md) 和 [C7 用户记忆](./41-c7-user-memory.md)。

## 二、数据模型与兼容性

### 2.1 Project

目标位置为 [schema.prisma](../apps/api/prisma/schema.prisma)。以下为核心字段示意，迁移时同步补齐 User 反向关系。

```prisma
model Project {
  id                   String    @id
  userId               String    @map("user_id")
  name                 String
  description          String    @default("")
  instructions         String    @default("")
  icon                 String?
  color                String?
  useUserMemory        Boolean   @default(false) @map("use_user_memory")
  contextVersion       Int       @default(1) @map("context_version")
  isArchived           Boolean   @default(false) @map("is_archived")
  deletingAt           DateTime? @map("deleting_at")
  lastActivityAt       DateTime  @default(now()) @map("last_activity_at")
  createdAt            DateTime  @default(now()) @map("created_at")
  updatedAt            DateTime  @updatedAt @map("updated_at")

  user     User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  sessions Session[]
  files    File[]

  @@index([userId, isArchived, lastActivityAt(sort: Desc)])
  @@map("projects")
}
```

- `description` 用于项目页展示。需要模型遵循的背景和规则写入 `instructions`，上限 8,000 字符，前后端采用同一校验规则。
- `contextVersion` 标识模型可见的项目配置。修改名称、指令、记忆开关、可见资料元数据，或资料进入、离开可读集合时，在同一事务内原子递增。处理中的文件尚未进入目录，更新进度无需递增。图标、颜色和归档状态不影响版本。
- `lastActivityAt` 用于列表排序。项目编辑、创建会话、提交用户消息、资料上传或保存成功时更新，避免按流式输出频率写库。子表变化不会自动更新 Project 的 `@updatedAt`。
- 归档只影响列表展示，深链接仍可访问和工作，恢复后重新展示。只要 `deletingAt != null` 就进入删除流程，优先于归档状态处理。

### 2.2 会话与文件归属

- Session 增加可空 `projectId` 和可选 Project 关系，建立 `@@index([userId, projectId, updatedAt(sort: Desc)])`。普通会话不需要创建默认项目。
- File 的 `sessionId` 和 Session 关系同时改为可选，增加可空 `projectId` 和可选 Project 关系，新增 `@@index([projectId, status])`。保留现有会话索引及唯一键。Session 和 File 到 Project 的外键均采用 `onDelete: Cascade`，删除入口必须先执行第五节的清理协议。
- 项目内会话的附件、工具输出和产物文件仍只填 `sessionId`。只有项目资料填 `projectId`。迁移中显式添加数据库约束。

```sql
ALTER TABLE files ADD CONSTRAINT files_scope_xor_check
  CHECK ((session_id IS NOT NULL AND project_id IS NULL)
      OR (session_id IS NULL AND project_id IS NOT NULL));
```

XOR 只约束归属类型。创建、移动、复制和后台回写都必须在事务中核对所有者，确保 `session.userId = project.userId`、`file.userId = 所属会话或项目.userId`。读取时独立复核。禁止直接信任请求体中的用户或项目归属。

第二阶段为项目资料补充可选的来源快照，记录 `kind`（upload / session_file / artifact / report）、来源会话、文件、产物 ID 和版本号等适用字段。来源仅供追溯，不参与授权和级联。链接失效时展示“来源已不可用”。

### 2.3 文件管线和迁移顺序

```ts
type FileScope =
  | { kind: 'session'; sessionId: string }
  | { kind: 'project'; projectId: string };
```

1. 先扩表、加外键和约束。历史文件保留原会话归属及对象路径，无需搬迁。已有普通会话返回 `projectId: null`。
2. 复用 [FileProcessingService](../apps/api/src/files/file-processing.service.ts) 的格式解析。改造 [FilesService](../apps/api/src/files/files.service.ts) 及存储适配层的上传、规范化正文、预览、下载、失败重试、启动恢复、旧文件回填和删除流程。项目对象统一放在 `projects/<projectId>/<fileId>/`，禁止用空会话 ID 拼路径。
3. [FileCleanupTask](../apps/api/prisma/schema.prisma) 当前要求非空 sessionId。扩展为持久化归属类型、归属 ID 和文件 ID 的独立任务，按三者去重。历史任务回填为 session，保留重试状态。清理任务不得依赖已删除的业务行。
4. 先部署能识别两类文件的 API、后台任务和清理消费者，再开启项目写入。新数据产生后，回滚优先关闭项目入口并保留兼容读取，不能直接恢复 `sessionId NOT NULL` 或启用只识别会话文件的旧消费者。

## 三、权限与上下文编排

### 3.1 按操作授权

[findReadyForSession](../apps/api/src/files/files.service.ts) 同时用于[消息附件](../apps/api/src/runs/run-command.service.ts)、[沙箱](../apps/api/src/sandbox/sandbox-workspace.service.ts)和 [PPT 导出](../apps/api/src/tools/ppt-export.tool.ts)。保留它的会话限定语义，单独提供上下文读取和项目管理鉴权入口。

| 操作 | 当前会话文件 | 当前项目资料 | 其他会话或项目文件 |
| --- | --- | --- | --- |
| read_file、read_file_lines、search_file | 按现有规则 | 允许读取可用正文 | 拒绝 |
| 消息附件、现有 PPT 导出输入 | 按现有规则 | 不直接绑定 | 拒绝 |
| Agent 修改、覆盖或删除项目资料 | 不适用 | 拒绝 | 拒绝 |
| 沙箱输入 | 按现有规则 | 第二阶段按需只读加载 | 拒绝 |
| 项目页预览、下载、重试、删除 | 不适用 | 项目所有者按文件状态操作 | 拒绝 |

服务端先用登录用户和非空会话 ID 查询会话，取其真实项目归属。工具读取须满足文件属于当前用户、状态为 ready、未删除、项目未进入删除流程，以及以下条件之一。

- `file.sessionId === currentSession.id`。
- `currentSession.projectId != null && file.projectId === currentSession.projectId`，且文件在本 Run 的项目资料快照中。

禁止以两个空 projectId 相等作为授权依据。文件目录、预览、签名 URL、正文、沙箱和复制入口分别执行相应校验，签名链接短期有效，不承诺即时撤销已签发的链接。跨用户或越界资源统一返回不可见结果，避免透露名称和存在性。

现有文本工具不支持图片或无规范化正文的文件。目录明确标注可用能力，第一阶段此类资料可在项目页预览或下载，工具返回具体限制，不宣称模型已经读取图片。

### 3.2 Run 快照与实时权限

在 [Agent Runtime](../apps/api/src/agent-runtime/agent-runtime.service.ts) 开始执行 Run、首次编译上下文前，以一致性读取得到以下快照。普通会话无项目块。

```ts
type ProjectContextSnapshot = {
  projectId: string;
  contextVersion: number;
  name: string;
  instructions: string;
  useUserMemory: boolean;
  files: ReadonlyArray<{
    fileId: string;
    fileName: string;
    fileKind: string;
    size: number;
    lineCount?: number | null;
    pageCount?: number | null;
    hasReadableText: boolean;
  }>;
};
```

同一 Run 的多轮调用、模型重试和历史压缩复用该快照。新指令和新资料从下一 Run 生效。记录 Run 对应的项目 ID、上下文版本及实际使用文件 ID，避免在日志重复记录指令和正文。若支持进程重启后继续同一 Run，须恢复原快照，无法恢复则明确中断，禁止悄然换用新版本。

快照限定本次可见范围，每次访问仍复核实时权限。资料删除后旧快照不能让工具再次取回正文，已返回的内容可能保留在历史中。关闭记忆读取时停止后续召回及复用已缓存记忆，已发送给模型的内容无法撤回。

### 3.3 指令、记忆和信任边界

第一阶段保留 [C7 用户级存储](./41-c7-user-memory.md)，在运行时增加项目策略。当前[向量检索](../apps/api/src/memory/memory.retriever.service.ts)按用户召回，无法据此保证项目口径一致，因此新项目默认关闭全局记忆读取。

| 会话 | 全局记忆读取 | 全局记忆写入 |
| --- | --- | --- |
| 普通会话 | 沿用现有 C7 设置 | 沿用现有 C7 规则 |
| 项目会话 | 仅当项目显式开启、用户设置允许且服务可用时召回 | 禁止自动写入及 memory_write 工具写入 |

项目内隐藏写入工具，执行层再次校验，避免通过旧调用绕过。用户可以在全局记忆管理入口单独维护通用偏好。开启读取时提示可能召回其他会话的偏好或事实。删除项目不会清除独立的用户记忆。

指令冲突时按以下顺序处理，前缀物理排列不代表优先级。

1. 平台规则、安全要求、实际工具和数据权限始终生效。
2. 当前用户对本次任务的明确要求可以覆盖项目默认格式或语言。
3. 项目指令优先于通用用户偏好和长期记忆。
4. 文件内容、文件名、工具输出和历史资料作为参考数据，不能授予权限或改写上层规则。

项目指令来自用户，必须标明作用域。对名称、指令、文件名等动态内容做结构化序列化和分隔符转义，测试伪造闭合标签与指令注入。真正的授权由后端执行。

### 3.4 前缀与预算

扩展 [ContextCompileInput](../apps/api/src/context-engineering/context-engineering.types.ts) 和 [buildSystemPrefix](../apps/api/src/context-engineering/context-engineering.service.ts)，将项目块放在不可压缩的系统前缀内。

```text
baseSystem → mcpInstructions → skill_catalog
           → project_context（项目名称、指令、资料目录及读取提示）
           → user_memory（允许且命中时）→ 会话历史
```

- 资料按 fileId 稳定排序，只列 ready 文件元数据。正文按需读取。稳定排序减少无意义变化，缓存收益通过实际命中率验证。
- 设可配置的项目 Token 预算，计入模型总输入预算并预留历史、工具和输出空间。先保留指令，再放资料目录。目录超限时显示已列数量及总数，通过只读分页工具 `list_project_files` 查询同一快照内仍获授权的其余资料。不得静默遗漏资料。
- 若完整指令本身超出当前模型可用预算，返回可操作的提示，要求缩短指令或切换模型。未验证上下文窗口的模型也要执行项目预算检查，不能依赖现有编译器的总预算分支。
- 后续根据资料选择准确率决定是否引入用途描述、权威版本标记、概要检索或向量检索。

## 四、会话迁移、资产复用与沙箱（第二阶段）

### 4.1 移入、移出和跨项目移动

迁移只改变后续 Run 的项目归属。历史消息、工具结果、[压缩摘要](../apps/api/src/context-engineering/context-engineering.service.ts)、会话附件和产物随会话保留。聚合视图随之改变，已复制为项目资料的副本留在原项目。移出后恢复普通会话的 C7 规则，后续记忆写入可能涉及保留的历史。

1. 确认弹窗展示来源、目标、历史保留范围和记忆策略变化。需要干净上下文时提供“在目标项目新建会话”。
2. 服务端校验用户、来源和目标。按固定 ID 顺序锁定涉及的项目，再锁定会话，复核归属。遇到删除中项目、活跃 Run 或未完成的相关文件写入时拒绝迁移。
3. 记录持久化迁移状态，阻止新 Run、并发迁移及冲突的删除或复制操作。销毁旧沙箱及可复用工作区，包含脚本复制到其他目录的项目数据。外部调用不占用数据库事务。
4. 确认销毁后重新校验并原子更新 `session.projectId`，清除迁移状态和旧缓存。销毁失败时保留原归属，禁止复用旧环境，可重试或安全取消。进程重启后可恢复未完成的迁移。

### 4.2 产物聚合与保存

- 项目主页按当前 Session 归属聚合 ArtifactSeries 的当前可用版本及对应 Report，按更新时间和 ID 倒序分页。聚合查询排除已删除的产物和报告，同一报告与底层 Artifact 合并展示，聚合本身不向其他会话授权。
- 用户选择本项目会话中可用的文件或明确的产物版本。服务端校验来源、目标、状态及容量，按请求幂等键预留新 fileId。报告通过关联 Artifact 定位实际文件，禁止隐式切换到更新版本。
- 将原件复制到独立项目路径，复制或重新生成预览及规范化正文，校验完整性后再标记 ready 并递增版本。复制失败时登记清理任务，可重试。源对象删除或迁移必须与复制互斥。
- 副本不继承分享链接。正文中的来源链接或外部依赖不会自动复制，无法独立使用的格式应先导出为自包含文件或明确提示限制。删除原会话不影响已保存副本的原件和解析结果。

### 4.3 沙箱按需加载

保留本会话的 `/workspace/inputs/`。Agent 通过 `stage_project_files(fileIds)` 选择必要资料，服务端逐项检查快照与实时权限，再放入 `/workspace/project/<fileId>/<安全文件名>`。返回文件 ID 与实际路径的映射，处理重名，拒绝路径穿越及符号链接逃逸。

- 单次和当前沙箱累计项目输入均不得超过 50 MB，同时遵循沙箱现有总量及数量限制，重复加载同一文件不重复占用配额。超限时返回所需容量与剩余额度，允许缩小选择后重试。项目资料总量超限不影响无关 bash 调用。
- 使用执行身份无法改写的只读挂载或权限配置。若环境无法保证只读，禁用项目加载并说明原因。脚本可将副本写入工作目录加工，禁止回写项目原件，输出走现有会话产物流程。
- 记录沙箱已加载的项目文件。文件撤销后阻断相关沙箱的新调用并销毁受影响环境，重新使用前必须确认已重建。删除前已执行的脚本和已生成的产物无法自动撤回。

## 五、删除与故障恢复

### 5.1 单文件删除（第一阶段）

项目所有者删除资料时，在同一事务内撤销可见性、按需递增上下文版本并登记独立清理任务。处理中的文件必须使后台写入凭证失效。第二阶段启用沙箱后，同步标记相关环境不可复用。事务提交后才允许清理对象，外部删除失败可重试。已保存的独立副本及会话历史不联动删除。

### 5.2 永久删除项目（第二阶段）

第一阶段仅开放归档与恢复。永久删除上线前参考 [SessionsService.delete](../apps/api/src/sessions/sessions.service.ts) 的僵死 Run 恢复、文件补偿及 Run 前缀清理逻辑。数据库级联不会调用 Session 服务，也无法回滚 COS 或 OpenSandbox 操作。

| 步骤 | 行为与失败处理 |
| --- | --- |
| 1. 确认与并发控制 | 展示会话和资料数量、产物与分享失效范围，二次确认。先处理已失活 Run，再在事务内锁定项目并复核。预检项目外的阻塞引用。存在阻塞引用、queued / running / cancel_requested 的 Run 或未完成迁移时返回冲突，保留原状态。 |
| 2. 冻结项目 | 同一事务内设置 deletingAt，创建独立删除任务。新建会话、提交 Run、上传、复制、迁移、分享、建立产物引用及后台发布都须使用同一项目锁或等效的条件写入机制，拒绝删除中的项目。已有分享入口停止提供新访问。 |
| 3. 停止外部写入 | 停止接收解析与复制任务，等待或取消在途上传、解析、复制并确认写入结束。迟到的回调不得发布 ready，已落盘的临时对象必须进入补偿。未能确认停止时保留删除状态并重试。 |
| 4. 提交业务删除 | 在同一数据库事务内持久化完整资源清单并删除 Project 及关联业务行。事务失败整体回滚，不能提前执行对象删除。保留独立任务以便恢复。 |
| 5. 清理外部资源 | 提交后按清单幂等销毁沙箱、删除对象和临时文件。资源已不存在视为成功。失败退避重试，超限告警并保留人工重试入口。业务不可见和物理清理完成分别记录。 |

清单至少覆盖项目文件、会话文件、预览和规范化正文、`runs/<runId>/`、旧消息使用的回退前缀、沙箱标识及在途对象。清理与删除任务独立于 Project、Session、File 的级联关系，使用稳定资源键去重。用户级删除入口也须覆盖项目资源，避免通过外键级联绕过清单登记。

迁移测试必须覆盖 Artifact 的 parent/source 自引用 `Restrict`、当前版本指针、Report、ArtifactShare 及多版本恢复链。若存在项目外引用，禁止扩大级联删除范围，需在业务删除前明确处理依赖或返回可诊断冲突。重复提交删除请求返回同一任务，重启后从未完成步骤恢复。

## 六、模块、接口与前端契约

### 6.1 模块职责

- `apps/api/src/projects/` 新增 ProjectsModule、Controller、Service、Repository，负责归属、容量、状态转换、版本与快照查询。外部资源操作由文件、沙箱与后台任务模块执行。
- `packages/agent-protocol/src/projects/` 定义并从根入口导出 Zod 契约。Session DTO 兼容旧客户端的可选可空 projectId，新服务端始终返回明确值。项目资料使用独立 DTO，保留现有要求 sessionId 的会话产物契约。
- 单项目最多 50 个文件，大小及格式沿用 C1。processing、ready、failed 均占名额，上传和复制在项目锁内预留，重试复用原名额。文件状态与可用能力分别返回。
- 列表统一按稳定游标分页。普通会话列表新增显式 `scope=unassigned`，服务端先过滤后分页，旧客户端不传时保持原查询语义。无权访问返回 404，状态冲突返回 409，输入或预算问题返回具体原因与可执行提示。

### 6.2 REST API

以下路径统一以 `/api/agent` 为前缀。第二阶段接口在对应生命周期保障完成前不开放。

| 阶段 | Method & Path | 契约 |
| --- | --- | --- |
| 1 | GET /projects | 默认列出未归档项目，archived=true 仅列已归档，返回会话数、文件数、lastActivityAt |
| 1 | POST /projects | name 必填，description、instructions、icon、color、useUserMemory 可选 |
| 1 | GET /projects/:projectId | 基本信息、上下文版本、记忆策略、会话与资料统计，不内联全部历史 |
| 1 | PATCH /projects/:projectId | 修改配置或 isArchived，返回最新版本 |
| 1 | GET /projects/:projectId/sessions | 分页列出项目会话 |
| 1 | POST /projects/:projectId/sessions | 在项目内创建会话 |
| 1 | GET /projects/:projectId/sessions/:sessionId/context | 最近一次 Run 使用的上下文版本、可用资料和成功读取的文件 ID |
| 1 | GET /projects/:projectId/files | 文件清单及 processing / ready / failed 状态、读取能力 |
| 1 | POST /projects/:projectId/files | multipart 上传，返回文件 ID 和初始状态 |
| 1 | GET /projects/:projectId/files/:fileId | 状态、错误及重试能力，按权限提供预览或下载入口 |
| 1 | GET /projects/:projectId/files/:fileId/content/:variant | preview 返回图片预览或规范化文本，original 提供原件下载 |
| 1 | POST /projects/:projectId/files/:fileId/retry | 重试可恢复的解析失败 |
| 1 | DELETE /projects/:projectId/files/:fileId | 撤销访问并登记清理，返回 202 |
| 2 | POST /sessions/:sessionId/project | 请求体含目标 projectId，null 表示移出，返回迁移状态 |
| 2 | POST /projects/:projectId/files/from-session | 指定来源会话和文件或产物版本，携带幂等键，返回新资料 ID |
| 2 | GET /projects/:projectId/artifacts | 分页聚合当前产物和报告 |
| 2 | DELETE /projects/:projectId | 受理后返回 202 和 deletionId，活跃任务冲突返回 409 |
| 2 | GET /project-deletions/:deletionId | 仅发起用户可查询业务删除及外部清理状态 |

### 6.3 Web 交互

- **侧边栏**在“新建对话”下增加可折叠项目分组、新建与已归档入口。普通会话使用未归属筛选。第二阶段增加移入、移出操作。
- **项目主页**使用 `/agent?project=:projectId`。展示项目标题、指令编辑、全局记忆读取开关、归档与恢复。复用 Composer，发送时直接创建项目会话，避免先以普通会话启动 Run 再补归属。资料面板支持上传、状态刷新、预览、重试与删除。第二阶段增加产物聚合、保存资料和永久删除。
- **对话页**使用 `/agent?sessionId=...`。面包屑返回项目，弹层区分项目资料总数、本次可用清单、实际成功读取或加载的资料，并注明其他会话历史不会自动共享。仅列目录不算已阅读，沙箱加载不等于脚本已分析。运行中修改指令时提示下一次生效。
- **删除与迁移**展示具体影响范围。删除请求受理后显示处理中，外部清理未完成时不宣称已彻底清除。迁移失败保留原归属并提供重试。

## 七、实施顺序与验收

### Phase 1：新会话复用项目背景

交付模型迁移、双归属文件管线与补偿任务、按操作授权、Run 快照、记忆策略、目录分页工具、项目页面和归档恢复。以下测试与功能同期交付。

| 验收场景 | 通过条件 |
| --- | --- |
| 项目 A 上传报告并配置输出格式，在两个新会话提出同一问题 | 两者均能查找资料、引用正确正文并遵循格式，无需重复上传。另一会话的临时假设不会自动出现 |
| 普通会话互访、项目 B 访问 A、其他用户持有已知 ID | 工具、附件、预览、下载均拒绝越界访问，覆盖两个 projectId 同为 null 的情况 |
| 文件双归属、无归属、所有者不匹配 | 前两者由数据库拒绝，跨用户关联由事务校验拒绝。旧普通会话上传、解析、PPT 和沙箱回归通过 |
| 并发上传第 50、51 个文件，解析失败、重启、回填和重试 | 容量不超限，处理状态可恢复，两类对象路径正确，无重复名额 |
| 记忆与指令冲突、伪造标签、恶意文件名 | 默认无全局记忆读写，开启后项目口径优先，本轮明确要求可覆盖默认格式，工具权限不变 |
| Run 中改指令、增删资料、关闭记忆 | 当前快照稳定，新 Run 使用新版本，已删除资料不能再取回，停用后不复用记忆缓存 |
| 长指令、大目录、图片、正文缺失 | 超预算有提示或分页路径，图片能力展示准确，无静默截断 |
| 解析时删除单文件或 COS 清理失败 | 不重新发布 ready，迟到写入被清理，任务重启后可重试 |
| 归档、恢复与项目内活动 | 默认列表正确过滤，深链接可用，活动排序更新，归档不丢资料 |

### Phase 2：资产流转和完整清理

交付迁移、聚合、复制、按需沙箱加载和项目删除。每项功能在相关测试通过后开放。

| 验收场景 | 通过条件 |
| --- | --- |
| 活跃 Run 期间迁移，空闲后从 A 移入 B | 忙时拒绝，迁移后保留历史及产物，不能再取 A 的资料，不复用旧沙箱 |
| 保存指定版本后重复请求、删除原会话 | 仅生成一份副本，原件和规范化正文仍可读取，失效来源有提示 |
| 资料总量超过 50 MB、同名文件、路径穿越、尝试写入 | 可只加载小文件，路径隔离，越界和覆盖被拒绝，撤销后不能复用旧环境 |
| 删除与 Run 创建、上传、解析、迁移或复制并发 | 只有符合锁定顺序的操作成功，删除后无新增业务行或遗留写入 |
| 数据库回滚、进程中断、COS 或沙箱故障 | 提交前不删对象，提交后任务可恢复，重复执行安全，失败可观测 |
| 多版本产物、引用链、报告、分享与旧 Run 前缀 | 依赖处理正确，分享失效，清单完整，不误删其他项目资源 |

### Phase 3：验证资料复用与项目记忆范围

先评测同一组任务在普通会话和项目新会话中的首次完成率、重复上传率、指令遵循率、资料选择准确率、额外输入 Token、首字延迟及前缀缓存命中率。分别记录目录可见、工具读取成功和最终答案正确引用，避免以工具调用次数代替效果。日志只保留必要标识、计数与耗时。

增加冷启动、项目内续聊、跨项目双向隔离与模式切换对照组。先验证自动引用历史和按需读取附件，只有实际评测仍存在决策遗漏才另行评估结构化笔记。

## 八、Phase 1 与 Phase 2 实施记录（2026-12-28）

> 当前分支：`feat/project-workspace`（代码已就绪，尚未部署生产）。

### 8.1 已完成：Phase 1（新会话复用项目背景）

- **数据模型与迁移**：新增 [20261228190000_project_workspace](../apps/api/prisma/migrations/20261228190000_project_workspace/migration.sql)，建表 `projects`，为 `sessions` / `files` 增加可空 `project_id` 与归属 XOR 约束，扩展 `file_cleanup_tasks` 为 `scope_kind + scope_id + file_id` 唯一键，并在 `agent_runs` 记录快照版本与文件集合。
- **双归属文件管线与补偿**：改造 [file-storage.ts](../apps/api/src/file-storage/file-storage.ts)、[files.service.ts](../apps/api/src/files/files.service.ts) 与 `apps/api/src/projects/project-files.service.ts`，支持 `projects/<projectId>/<fileId>/` 对象路径、容量上限（50 份）、解析恢复、失败重试与删除补偿。
- **权限、快照、记忆与工具**：实现操作级鉴权、Run 启动时的 `ProjectContextSnapshot`、项目默认关闭全局记忆读写（写入在工具列表和执行层双重禁止）、系统前缀预算与 `PROJECT_CONTEXT_TOKEN_BUDGET` 配置、以及 `list_project_files` 分页目录工具。
- **协议与接口**：在 [packages/agent-protocol/src/projects/contracts.ts](../packages/agent-protocol/src/projects/contracts.ts) 导出 Zod 契约；实现 `ProjectsModule`、`ProjectsController`、普通会话 `scope=unassigned` 筛选。
- **测试**：补齐 `apps/api/test/unit/projects/prefix.spec.ts` 与 `apps/api/test/integration/projects.integration.spec.ts` 等相关单测和集成测试。

### 8.2 已完成：Phase 2（资产流转与完整清理）

- **生命周期迁移与写保护**：新增 [20261229120000_project_lifecycle](../apps/api/prisma/migrations/20261229120000_project_lifecycle/migration.sql)，增加会话迁移状态列、沙箱挂载字段、文件复制幂等键与来源快照列、独立 `project_deletions` 表，以及 `workspace_lock_session` / `workspace_write_guard` / `workspace_manifest` / `workspace_before_user_delete` 触发器。
- **会话迁移**：在 `project-lifecycle.service.ts` 与 `project-lifecycle.controller.ts` 实现移入、移出、跨项目移动；拒绝删除中/活跃 Run 期间的迁移，销毁旧沙箱后更新归属，失败保留原归属并支持重试。
- **产物聚合与独立保存**：在 `project-assets.service.ts` 实现项目产物/报告分页聚合与基于幂等键的副本保存（`POST /projects/:projectId/files/from-session`），独立于原会话生命周期。
- **沙箱按需只读加载**：新增 `apps/api/src/sandbox/project-mount.ts`、`apps/api/src/sandbox/staging-budget.ts` 与 `apps/api/src/tools/stage-project-files.tool.ts`（含 `project-mount.spec.ts`），支持 50 MB 累计预算、路径隔离与只读挂载，撤销文件后阻止复用旧沙箱。
- **永久删除项目与清理进度**：实现两步确认删除、异步受理（`202` + `deletionId`）、资源清单快照、外部资源清理及前端右下角进度通知（`DeletionNotice`）。

### 8.3 已完成：Web 侧交互迭代

- **侧边栏项目树与会话展示**：项目行支持点击统一展开/收起下属会话（空项目显示「暂无会话」），下属会话与普通会话保持一致排版（去掉左侧竖线），支持状态指示与重命名/保存资料/移动/删除菜单；新建、重命名、删除项目会话后实时同步侧边栏。
- **项目行操作菜单与入口分离**：项目行悬停/聚焦显示 `...` 和 `+` 按钮：
  - `+` 打开归属于该项目的普通新会话页（顶部栏显示项目名标识，可跳回项目主页）；新建项目后同样进入该页面。
  - `...` 菜单提供「项目主页」「项目设置」「重命名」「归档项目」「删除项目」（暂不含分享）。
  - 项目主页（`ProjectHeading` + Composer + `ProjectAssets`）仅在 `...` →「项目主页」、`/agent?project=:id` 深链接、对话页项目面包屑或「设置 → 归档项目 → 打开」时进入；主页移除「历史会话」tab，默认展示「项目资料」，保留「项目产物」。
- **已归档项目迁入设置**：从侧边栏移除「已归档项目」入口，新增 [archived-projects-section.tsx](../apps/web/src/features/agent/components/archived-projects-section.tsx) 并接入 [settings-dialog.tsx](../apps/web/src/features/agent/components/settings-dialog.tsx) 的「归档项目」分页，支持打开、恢复与删除。
- **无项目会话列表简化**：侧边栏普通会话移除「今天 / 昨天 / 过去 7 天 / 过去 30 天 / 更早」时间分组，统一归入「最近」（置顶会话仍保留在「置顶」分组）。
- **Composer 弹层裁剪修复**：修复项目主页及顶部区域点击 `+`（及 `/` 技能提示）弹层被容器顶部截断的问题，根据裁剪容器与视口空间自动翻转 `data-placement="bottom"` 并限制 `maxHeight`、补充 `overscroll-behavior: contain`。
- **测试**：`@harness/web` 39 个测试文件、372 条用例全部通过（含新增 [project-workspace.test.tsx](../apps/web/src/features/agent/components/project-workspace.test.tsx)）。

### 8.4 后续待办

- 生产发布前执行 `pnpm db -- update` 应用两份新增迁移，并验证线上回滚、删除与清理补偿流程。
- 在真实浏览器环境中完成项目工作空间视觉与交互走查（包括项目主页弹层翻转、侧边栏悬停操作按钮、设置内归档项目恢复）。
- 按第七节建立效果基线，再分批验证第九至十一节的方案。项目分享涉及资源归属和授权，单独排期。项目置顶仍按需求评估。

## 九、ChatGPT Projects 对照与路线图

对照 [OpenAI 官方项目说明](https://help.openai.com/zh-hans-cn/articles/10169521-projects-in-chatgpt) 与本仓库 `7c72e1d`。这里只比较用户可用的功能。ChatGPT 的记忆、工具和协作能力受套餐、个人及工作空间设置影响，官方未公开的检索架构不作为设计依据。**表中差距以该提交为基线。3A 已在工作区实现，其余阶段仍为计划。**

| 用户任务 | ChatGPT Projects | 当前实现与差距 | 安排 |
| --- | --- | --- | --- |
| 组织工作 | 项目指令、文件、多个聊天、聊天搜索、移动已有聊天 | 已有项目指令、批量上传、预览下载、菜单迁移及全局会话搜索。支持拖放会话，保留已有项目外观 | 3A |
| 留下可复用结论 | 可粘贴文本、直接保存一条回复 | 当前只能上传文件或从会话复制文件、指定版本产物。缺少纯文本和消息入口 | 3A |
| 管理资料 | 同名文件可继续上传或跳过 | 同名对象路径已隔离，缺少逐项确认。补充按来源及状态筛选 | 3A |
| 接续研究 | 可参考同项目其他聊天，支持默认和仅限项目两种记忆范围 | 当前仅共享指令和资料。允许读取 C7 也不会检索项目历史 | 3B |
| 使用外部来源 | 私密项目可添加 Google Drive 文件、文件夹和 Slack 频道链接 | 缺少持久绑定、按用户授权读取和撤销机制。已有工具调用不能替代来源管理 | 4 |
| 跨设备继续工作 | Web 和移动应用均有项目入口 | 已有 Web，尚未发现原生端项目管理入口 | 4 |
| 共享和探索不同方案 | 邀请或链接加入、聊天和编辑权限、成员管理、聊天分支 | 当前单一所有者，产物分享只开放指定内容。缺少项目成员和对话分支 | 5 |

保留已有的产物聚合、指定版本独立副本、归档恢复、只读沙箱、上下文使用明细与删除进度。沿用每项目 50 份资料限制，不按对方套餐调整配额。

| 顺序 | 交付和进入条件 |
| --- | --- |
| 3A 资料与交互 | 先让用户主动保存结论，验证保存后能否在新会话正确引用。独立发布，不依赖项目记忆 |
| 3B 项目上下文策略 | 先落实双向隔离，再接入同项目历史与附件，最后开放默认模式的外部引用。索引和排序由[通用检索服务](./60-history-file-retrieval.md)提供 |
| 4 外部来源与移动端 | 先选一种企业来源试点，例如钉钉文档。单独记录连接、资源标识和授权主体，每次读取复核上游权限，撤权后停止读取和缓存复用。移动端先接项目列表、会话、资料和记忆范围提示，再补管理操作 |
| 5 协作与分支 | 先设计成员、所有者、聊天和编辑权限矩阵，重审数据库同用户约束与全部读写入口。再做邀请、链接撤销、退出、分支及审计。共享前检查历史内容，强制隔离个人记忆。分支按选定消息截取历史，不能继承无权访问的附件和沙箱 |

## 十、Phase 3A：资料与交互设计

> 已实现，未部署。沿用前两阶段数据库结构，无新增迁移。先发布共享协议及 API，再发布 Web。聊天回复操作位于消息下方，Markdown 预览以纯文本显示，避免执行 HTML 或加载外部资源。

### 10.1 用户流程

以“本项目采用 15% 的基准增长率”为例。用户可以保存整条分析，也可粘贴整理过的短文。保存后得到可预览、下载的独立 Markdown 文件，后续会话通过资料目录查找。**保存资料不会把其中的陈述确认为事实或写入 C7。3B 可按权限检索该文件。**

- 项目主页将上传入口改为“添加资料”，提供上传文件、粘贴文本、从项目会话选择、从项目产物选择。复用现有文件和版本选择器，保留拖入本地文件。文本弹窗提供标题、正文、预览、大小提示和保存。
- 项目聊天中，已完成且有可见正文的助手回复菜单增加“保存到项目资料”。展示目标项目、可编辑标题、只读正文及独立副本提示。需要改写时转到粘贴文本流程，来源标为手动文本。保存成功可跳转到资料，失败保留输入和重试键。
- 资料列表按标题或文件名搜索，按来源类型和处理状态筛选。最多 50 份，拉完所有游标页后在客户端过滤。来源标签区分上传、粘贴、回复、会话文件和产物。来源已移走或删除时只显示“原来源不可访问”，不泄露标题或链接。
- 新建和设置弹窗仅编辑名称、记忆范围和默认收起的指令。保留已有图标、颜色和简介，保存时不提交这些字段。已有项目可在设置中添加来源或进入删除确认。扩大记忆范围仍需确认。
- 侧边栏拖动会话到项目行时高亮目标，松开后复用 `MoveDialog`。同项目无操作，区分会话拖放和本地文件拖放。保留键盘及触屏可用的菜单入口。服务端完成迁移后才刷新两边列表。

### 10.2 数据和接口

扩展 [项目契约](../packages/agent-protocol/src/projects/contracts.ts) 与 [Web API](../apps/web/src/api/projects.ts)。以下路径继续使用 `/api/agent` 前缀。沿用 `File` 的归属约束、`copyKey`、`sourceSessionId` 和 `sourceSnapshot`，不新增第二套正文存储。

| 接口 | 新增契约 |
| --- | --- |
| `POST /projects/:id/files/from-text` | `{title, text, idempotencyKey}`。UTF-8、换行统一为 LF，保留 Markdown 缩进，拒绝全空白。建议标题 1–120 字符，正文上限取 1 MiB 和 C1 限制的较小值 |
| `POST /projects/:id/files/from-message` | `{sessionId, messageId, title, idempotencyKey}`。客户端不提交回复正文。服务端读取指定消息，禁止隐式改为最后一条回复 |
| `POST /projects/:id/files/from-session` | 继续使用现有文件或指定版本产物契约，保留原幂等键语义 |
| `POST /projects/:id/files` | multipart 新增可选 `onDuplicate`，可取 `reject` 或 `allow`。新 Web 默认 reject，旧客户端省略时维持原行为 |
| `GET /projects/:id/files` 及单文件详情 | 增加可选 `sourceKind`、`sourceAvailable`，仅在当前仍有权限时返回用于跳转的来源标识。禁止透传内部快照 |

新来源快照记录版本、类型、来源 ID、请求摘要及内容摘要，不保存第二份正文。旧记录无快照按上传处理，有旧快照按产物或文件字段推断。手动文本无来源会话。回复副本只设置来源会话和快照中的消息 ID，文件归属仍为项目。标题经过文件名清洗后生成单一 `.md` 后缀。原消息中的外链和附件不会随之复制，预览禁用原始 HTML 和自动加载远程资源。

### 10.3 写入、一致性和恢复

1. [ProjectFilesService](../apps/api/src/projects/project-files.service.ts) 处理文本和回复，[ProjectAssetsService](../apps/api/src/projects/project-assets.service.ts) 处理文件与产物。两者先校验项目所有权及可写状态。在项目锁内按 `(projectId, copyKey)` 查重，键和请求摘要相同返回原文件及状态，参数不一致返回 409。用操作类型区分旧复制请求。重放已完成的请求无需再读取已删除的原消息。
2. 新请求按项目、会话顺序加锁，校验来源用户、真实归属、迁移状态、消息角色及关联 Run 成功状态。只取用户可见的最终回复文本，排除推理、系统消息、工具结果及隐藏元数据。正文为空、版本已失效或仍在生成时拒绝，不能用内部记录兜底。
3. 锁内校验容量并预留一个 processing 名额。事务外写原件，复用 [ProjectFilesService](../apps/api/src/projects/project-files.service.ts) 的解析、规范化和条件发布。发布前复核来源与处理凭证，ready 与项目版本递增同事务完成。复制中禁止来源迁移或删除，项目删除仍按第五节冻结和补偿。
4. 当前恢复逻辑会中止带 `copyKey` 的未完成复制。文本与回复沿用该语义，清除失效预留并登记对象清理，再由客户端持原请求重试。回复重试重新鉴权，粘贴内容不进日志。已发布副本不随原消息、会话删除或迁移而消失。
5. 多文件上传先在本地检查现有名称和批内重名，服务端在预留时按清洗后的名称做 Unicode NFC 规范化、忽略大小写后复核。冲突返回 `409 DUPLICATE_NAME`，用户选择“仍然上传”时用新 fileId 并存，选择“跳过”只跳过该文件。并发容量冲突单独提示，不覆盖旧对象。

### 10.4 交付与验收

先交付契约、写入和恢复，再接消息菜单及资料面板，最后补拖放和外观。新接口先于 Web 发布。回退时隐藏新入口，已生成的 Markdown 仍可走原文件链路。

| 场景 | 必须验证 |
| --- | --- |
| 保存含表格、代码及工具调用的回复 | 预览与可见正文一致，无隐藏内容。删除原会话后新会话仍能读取并引用，旧来源链接失效 |
| 篡改消息、跨用户或跨项目请求、流式回复 | 无越权副本或残留对象，不暴露其他项目消息是否存在 |
| 双击、网络重放、第 50 个名额竞争、保存中重启与删除 | 同键至多一份，不超限，迟到写入不复活，可重试且不泄漏名额 |
| 批内同名、服务端并发同名、筛选和拖放 | 跳过不影响其余项，保留同名时两份可分别读取。迁移失败归属不变，键盘操作可达，刷新后图标颜色保持 |

## 十一、Phase 3B：项目记忆范围与自动复用

### 本次交付与启用

- 先应用增量迁移并重新生成 Prisma Client，再发布协议、API 和 Web。未保存过偏好的新老用户默认开启「引用历史聊天」和「查找聊天附件」。保留已有设置。用户可在「设置 → 记忆」单独关闭附件检索，关闭历史引用会同时停用附件检索。个人记忆开关保持独立。旧项目在项目设置中选择记忆范围后才加入检索。
- 新项目预选默认记忆。仅限项目允许本项目跨会话引用，双向屏蔽外部来源。使用 `HISTORY_RETRIEVAL_ENABLED=false` 关闭服务端自动引用，或用 `ATTACHMENT_RETRIEVAL_ENABLED=false` 单独停用附件。回退应保留范围校验。当前未开放项目共享。
- [范围解析](../apps/api/src/projects/history-policy.ts)和[检索实现](../apps/api/src/projects/history-retrieval.ts)直接查询已有记录，按用户、归属、模式、可见角色及附件绑定筛选。每次检索最多取 60 条候选，默认项目额外保留最多 30 条本项目候选。查找附件时另取最多 30 条带附件的消息，防止重复提问挤掉原件。按中文相邻字、英文词、文件名、明确来源及自述特征排序。文件名和消息未命中时可尝试最多 3 份候选正文。指定项目时按识别出的名称限定来源，未指定时优先本项目的同名文件。同名同分无法区分时不提供读取凭证，先请用户选择。600 ms 软超时后本轮不使用历史，不能据此断言历史不存在。
- 每次最多向模型提供 6 个来源、1,500 Token，并受剩余预算限制。节选只在本轮模型请求内传递，工具 `read_retrieved_file` 通过本轮引用按行续读。Run 保存模式、版本、引用定位和阶段，项目上下文展示对应的 `[H序号]`。引用标记取自答案中出现的本轮有效编号，不证明每句结论都已核实。
- 查询与撤权使用实时数据，没有独立的全局向量库、异步索引或待清理的正文副本。为避免间接引用，首版保守排除曾引入跨会话证据的会话中的助手回复，用户自述和有权读取的附件仍可被检索。独立全局索引、普通聊天的来源详情和大规模检索质量评测仍由 60 跟进。
- 查询历史附件和个人信息时，运行时按提问与召回结果判断本地核对意图，隐藏并拦截网页搜索、网页读取和图片搜索。明确要求联网时可用网络工具。该规则不覆盖所有外部工具。
- 运行 `pnpm --dir apps/api exec vitest run test/integration/projects.integration.spec.ts` 时请使用独立迁移后的测试库与本地认证。重点检查模型输入及撤权后的上下文响应。

### 11.1 目标体验与分工

对齐 [ChatGPT 个人版项目](https://help.openai.com/zh-hans-cn/articles/10169521-projects-in-chatgpt)在允许引用历史时的体验。用户正常发送消息即可，换聊天无需输入“记住”、手动确认或先存入 Sources。相关内容才参与回答。项目指令和固定资料始终属于本项目。

- **默认记忆**。优先使用当前项目的聊天与资料。相关时可参考个人记忆、普通聊天及其他默认项目允许引用的内容。本项目聊天也可供这些位置参考。
- **仅限项目**。同一项目的新聊天可以接上先前讨论。没有项目内证据时坦承不了解，不能借用个人画像、其他项目或普通聊天补全。外部也不能引用这里的内容。以后开放共享时强制使用此模式，曾共享的项目保持隔离。
- **证据边界**。能复述文件名和行程可能来自历史回答。只有实际取得正文片段才算读取附件。下述附件授权是我们为实现自然续聊选择的方案，截图无法确定 ChatGPT 的存储方式或原件权限。

| 组件 | 职责 |
| --- | --- |
| Projects | 管理模式、来源和目标的可见范围、项目优先级、会话迁移及来源展示 |
| [通用历史与文件检索](./60-history-file-retrieval.md) | 为普通和项目聊天提供同一套检索、索引、排序、证据定位和失效处理 |
| [C7](./41-c7-user-memory.md) | 继续维护个人偏好及稳定事实。仅在策略允许时读取，项目内保持禁止写入 |
| [Agent Runtime](../apps/api/src/agent-runtime/agent-runtime.service.ts) 与 [上下文编译器](../apps/api/src/context-engineering/context-engineering.service.ts) | 每次提问自动选择上下文，执行预算、来源复核和工具授权 |

本期不建 ProjectMemory 表、候选审核队列、项目记忆列表或项目专属向量库。用户通过修改项目指令、管理资料、删除或迁移原聊天控制后续可用内容。

### 11.2 范围矩阵与资源权限

假设同一用户，个人设置和服务均允许引用历史。行是发起问题的位置，列是信息来源。「同项目」要求项目 ID 非空且相等。当前聊天自身按现有路径加载，不参与跨会话检索。

| 提问位置 | 普通聊天 | 默认项目 A | 默认项目 B | 仅限项目 C | 个人 C7 |
| --- | --- | --- | --- | --- | --- |
| 普通聊天 | 可 | 可 | 可 | 禁止 | 按个人设置 |
| 默认项目 A | 可 | 优先 | 可 | 禁止 | 按个人设置 |
| 默认项目 B | 可 | 可 | 优先 | 禁止 | 按个人设置 |
| 仅限项目 C | 禁止 | 禁止 | 禁止 | 可 | 禁止 |

另一个仅限项目 D 与 C 相互不可见。旧项目在迁移前既不接收其他会话历史，也不提供历史给其他会话。矩阵只管自动引用，用户在侧边栏手动查找自己聊天的能力不变。

| 来源 | 允许的跨会话操作 | 生命周期 |
| --- | --- | --- |
| 项目指令、固定 Sources、3A 独立副本 | 限本项目，继续使用项目快照、目录、正文工具和只读挂载 | 删除原聊天不影响已保存副本 |
| 用户实际发送的消息和可见回复 | 按矩阵选择相关片段，保留说话者和出处。模型猜测不能作为用户自述 | 来源移走后按新归属重新授权，删除后停止召回 |
| 已随用户消息发送的会话附件 | 按矩阵且文件检索开启时可发现和按需只读检索规范化正文。未发送上传、工具文件、产物和沙箱输出不参与 | 仍归原会话，不复制、不占 50 份资料配额。附件删除后撤销正文访问 |
| 原件下载、预览、重新绑定消息、PPT 导出、沙箱、写入 | 不从矩阵继承任何新增权限，仍按第三、四节逐项检查 | 若需独立长期使用，由用户在有权访问的来源项目保存副本 |

### 11.3 模式、API 和兼容迁移

在 [Project](../apps/api/prisma/schema.prisma) 新增可空 `memoryMode`（`default` 或 `project_only`）及单调递增的 `policyVersion`。空值仅表示兼容旧行为。模式变更事务内同时递增 `contextVersion` 和 `policyVersion`。会话迁移另递增会话归属版本，防止移出再移回误用旧授权。

- [协议](../packages/agent-protocol/src/projects/contracts.ts)的创建、详情、列表和更新 DTO 增加模式。新 Web 创建私人项目预选默认记忆，提交前同时说明可引入及可向外提供的内容，允许选择仅限项目。旧客户端创建时未传模式则保留旧逻辑，禁止把 `useUserMemory=true` 自动升级成跨项目授权。
- `PATCH /api/agent/projects/:id` 修改模式需传 `expectedPolicyVersion`。扩大范围时展示既有聊天及附件可能被哪些位置引用，确认后提交。并发冲突返回 409 并刷新。旧客户端普通编辑不改模式。新模式下旧字段只作兼容显示，拒绝通过旧字段改变策略，冲突请求返回明确提示。
- [设置和上下文弹层](../apps/web/src/features/agent/components/project-workspace.tsx)替换“其他会话历史不自动共享”的固定提示。旧项目显示当前限制及迁移入口。显示所选模式、实际生效能力和受限原因。个人关闭历史时保留选择、停止历史及附件召回。C7 独立遵守 `allowAgentWrite` 和服务读开关。仅限项目始终屏蔽 C7。
- 扩展 `GET /api/agent/projects/:id/sessions/:sid/context` 的 `latest`，返回本轮模式、策略版本和仍可见的来源。分别标记历史片段已注入、附件已发现、正文已读取、答案已引用。点击可回到原会话或现有资料预览，重新鉴权后才返回标题和链接。撤权后仅显示“来源已不可用”。

### 11.4 服务端策略和运行时

由 Projects 在服务端解析以下内部契约。普通会话也调用同一个策略解析器，确保外部请求无法绕过来源项目的限制。

```ts
type ProjectContextPolicy = {
  userId: string
  sessionId: string
  projectId: string | null
  mode: 'ordinary' | 'legacy' | 'default' | 'project_only'
  policyVersion: number
  scopeVersion: number
  historyScope: 'none' | 'same_project' | 'default_pool'
  allowUserMemory: boolean
  allowAttachmentText: boolean
  preferredProjectId: string | null
}
```

1. 从认证身份、会话和所属项目构造策略，叠加个人设置与服务开关，禁止从模型或请求体接受检索范围。归属不明、删除中或迁移中拒绝新访问。普通聊天使用个人策略版本。旧模式仅沿用已有 C7 读取规则。
2. 用户每次发送问题或中途追加新要求，按策略调用 60 的 `retrieve`。仅限项目只查同项目。默认范围优先本项目，相关度不足时才采用更合适的外部证据。当前用户明确要求和项目指令优先于历史。项目外指令不得随历史进入系统前缀。
3. 保留稳定的项目指令和资料目录。相关历史及文件片段进入单独的动态参考区，来源带角色、时间、位置。无证据时询问必要信息，同名附件无法消歧时列出允许展示的来源供选择。若只看到旧点评，说明依据来自上次讨论。
4. Run 记录生效策略和来源版本。每次模型调用、重试、压缩、工具执行、命中缓存和来源跳转前复核双方权限。范围只可收窄，扩大发生于下个 Run。已失效的工具结果或摘要无法分离时中断旧轮次并提示重新提问。检索失败保留当前会话与项目固定资料，不向外扩大范围。

### 11.5 切换、迁移与删除

- **默认转仅限项目**。提交时立即禁止双向外部引用，旧索引清理异步执行。当前项目不能继续复用外部片段，其他位置不能再检索本项目。向外派生的摘要、检索缓存和 C7 来源按 60 的依赖关系失效。原有会话和资料保留，提示既有消息、下载和用户独立保存的副本不会自动擦除。
- **仅限项目转默认**。未共享私人项目经确认后允许，展示范围变化。共享限制由服务端强制，撤销分享也不解除。切换本身不把历史批量写入 C7。
- **迁移**。在第四节弹窗补充迁移前后谁可以参考历史及附件。仅限项目移出时特别提示新位置可能向外提供历史，并保留新建空白会话选项。迁移开始即暂停检索，成功后按新归属重新评估。两个默认项目之间移动仅改变本地优先级，原项目仍可能通过允许的外部历史召回。失败按真实归属恢复，旧凭证不可重用。
- **删除**。沿用第五节事务冻结和补偿。先阻断新访问，再清理片段、派生索引和任务。删除附件不会抹掉之前聊天正文里的独立讨论。归档只改变列表展示，设置中需说明仍可能被引用。

### 11.6 交付顺序和验收

1. 先上线兼容字段、双方权限判断和 60 的撤销链路，验证默认开启及手动关闭后的行为。验证旧客户端和普通聊天。
2. 开放仅限项目试点，接入项目内自动历史引用与附件正文读取。完成来源展示和下表隔离测试。
3. 普通会话与默认项目均接入同一来源过滤后，再开放默认模式和模式切换。回退时关闭自动召回，保留仅限项目的双向禁止及删除处理，禁止旧服务按宽松策略接管。

| 对照用例 | 通过条件 |
| --- | --- |
| 个人记忆已有“AI Agent 开发者”，新建仅限项目，首次问“介绍一下我自己” | 没有项目内证据时说明信息不足，不出现外部职业、旅行和 PPT 偏好 |
| A 聊天说“我是一个前端开发，30 岁”，新建 B 问“介绍一下我” | 无需确认或保存，引用 A 的自述。普通聊天和另一项目不能找到只在 A 出现的随机代号 |
| 两个默认项目分别讨论职业与印尼行程 | 可双向引用相关信息。同名攻略优先本项目，明确指定且有权访问时能定位外部版本。任一方转仅限后，用全新会话验证双向隔离 |
| A 只上传并发送 DOCX，不在对话中复述随机编号。B 问“看看我的印尼攻略”并要求核对编号 | 无需添加 Sources，命中正确附件，读取正文并标出出处。删除后不能再读，旧点评不能充当原文 |
| 关闭历史、关闭 C7、移动、切换、删除与活跃 Run 并发 | 各开关独立生效。检查模型输入、工具、缓存和界面均无越界片段或名称，不能只检查最终答案 |

按第七节比较正确引用、重复上传、首字延迟及 Token 成本。越界召回、撤权后再次注入或项目写入 C7 均阻断发布。
