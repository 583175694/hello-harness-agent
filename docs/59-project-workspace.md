# 59. Project Workspace（项目工作空间）技术设计

> **状态：Phase 1 与 Phase 2 已实现（分支 `feat/project-workspace`，尚未部署生产）。** 第三阶段为后续规划。运行项目功能前需通过 `pnpm db -- update` 应用 `20261228190000_project_workspace` 与 `20261229120000_project_lifecycle` 两份迁移并重新生成 Prisma Client。项目上下文预算可通过 `PROJECT_CONTEXT_TOKEN_BUDGET` 调整，默认 8,192 Token，另受模型预算限制。

## 一、产品目标与边界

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

### Phase 3：按实际效果决定长期认知能力

先评测同一组任务在普通会话和项目新会话中的首次完成率、重复上传率、指令遵循率、资料选择准确率、额外输入 Token、首字延迟及前缀缓存命中率。分别记录目录可见、工具读取成功和最终答案正确引用，避免以工具调用次数代替效果。日志只保留必要标识、计数与耗时。

若主要失败来自遗漏已确认结论，优先验证用户可编辑的项目笔记、决策来源和进展摘要。若主要失败来自找不到相关文件，先验证用途描述和概要检索，再评估独立 RAG。项目级记忆需另行定义来源、冲突、过期、删除和用户确认机制。

## 八、当前实施进度（2026-12-28）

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
- 推进 **Phase 3** 效果评测（首次完成率、重复上传率、指令遵循率、前缀缓存命中率等），再决定是否引入项目笔记/概要检索/RAG。
- 非核心菜单增强（如项目分享、项目置顶）按后续需求排期。
