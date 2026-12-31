# Web 前端与 C5 Workbench 架构

> **定位**：规范 Web 端（`/agent`）的目录分层、认证/设置/对话交互，以及 C5 双 Tab 工作台（`WorkbenchShell`）与 HTML 安全预览/公开分享的浏览器隔离策略。

## 1. 架构与目录分层

```text
apps/web/src/
  api/                  # HTTP / SSE 客户端封装
  components/           # ai-elements, ui (shadcn), markdown-content
  design-system/        # typography (text-content 14px) / max-w-chat / --theme-* 暖灰主题
  features/
    auth/               # 手机/邮箱登录弹窗、AccountSection、SidebarUserMenu
    agent/
      components/       # agent-split-layout, workbench-views, deliverable-document-preview, artifact-share-dialog,
                        # settings-dialog (general|mcp|memory|usage), ppt-template-gallery, search-dialog
      composer/         # Lexical Composer（/、+、@skill、多附件、长文本粘贴转 TXT）
      hooks/            # split layout、runs、pending inputs (per-session 隔离)
      fixtures/         # /agent/preview 开发态场景
```

- **共享包**：`packages/{agent-protocol,agent-client,agent-conversation,agent-projection,agent-run-state,agent-ui-types}`，React 组件不直接解释 raw SSE 事件。

## 2. 现网核心能力与 Workbench 契约

### 2.1 对话、设置与全局能力

- **Auth 与 Settings**：手机/邮箱验证码登录；Settings 四分区：`general`（浅/深色、12–17px 字号）、`mcp`（CRUD/Test/allowlist）、`memory`（条数 + 统一开关）、`usage`（个人 Token 用量）。
- **对话与控制**：Sidebar 置顶/重命名/删除、跨会话搜索、Starter Prompts、PPT 模板库、URL `?session=<id>` 恢复；流式 Text + 内联 `tool_activity`、Plan 浮标、Clarification/Approval、Steer & Follow-up 队列、赞/踩 Feedback 与 Regenerate。

#### 设置类表单弹窗与项目界面

- 新建项目和项目设置使用 `components/ui/dialog.tsx` 的 `DialogContent variant="settings-form"`。复用设置页的遮罩、主题色、32px 圆角与阴影。短表单宽度上限 440px，窄屏保留两侧空隙，超高时面板内部滚动。删除确认沿用独立的警示弹窗。
- 标题使用 `DialogTitle`，表单使用 `settings-dialog__form`。字段依次使用 `settings-dialog__field`、`settings-dialog__field-label` 和 `settings-dialog__field-input`，多行输入追加 `settings-dialog__field-textarea`。字段间距 14px，标签与控件间距 6px。具体样式由 `styles/settings-dialog.css` 统一维护。
- 操作区使用 `DialogFooter className="settings-dialog__form-footer"`，取消与提交分别使用 `DialogCancel` 和 `DialogAction`。按钮高度 36px，主要操作靠右。保留键盘焦点、Escape 关闭和提交禁用态。记忆规则可折叠，权限范围变化的提示和确认始终可见。下拉选择统一使用 `components/ui/select.tsx`（禁止原生 `<select>`），弹窗内的辅助提示使用 `.settings-dialog__hint-box`，可点击链接或行内操作使用 `.settings-dialog__link` 颜色标识（不使用下划线）。
- 项目主页和普通新会话共用 `Conversation` 的输入组件。项目仅通过 `projectHeading` 和 `projectAssets` 提供输入框上下的内容。项目图标与名称水平居中，资料与产物按需展开。
- 项目任务顶栏使用常规字重，项目链接与任务名之间使用向右箭头。侧栏开关在两种状态下均使用 19px、1.5 描边的空心图标，通过 `aria-expanded`、操作名称和提示表明状态。

### 2.2 Workbench 双 Tab（`WorkspaceView`）与布局

- **桌面布局**：工作台收起时，对话和顶栏占满主区，输入框在主区居中。展开时调研默认 50/50，文件默认 40/60，优先使用用户拖动保存的 `pipishrimp.agent.split`。对话和工作台最小宽度分别为 420px 和 440px，容纳不下双栏时可在工作台和对话间切换。移动端（`<=768px`）沿用 Bottom Sheet。
- **自动展开**：普通回答和单次搜索保持收起。调研需有至少两步计划、两个已完成且调用 ID 不同的 `web_search` 或 `web_fetch`，并有抓取到的正文片段。本轮出现可用成果时优先展示文件。等待用户确认或本轮手动收起后不自动打开。
- **浏览与执行**：查看历史记录时，当前任务继续接收计划、审批和终态更新。通过「返回最新」恢复跟随。桌面浏览目标和开关状态按用户、会话隔离在 `sessionStorage` 中，刷新后校验目标有效性。
- **布局回归**：启动本地 Web 开发服务（端口 4317）并安装 `agent-browser` 后，在仓库根目录执行 `node scripts/check-workbench-layout.mjs`。脚本使用预览页验证实际分栏、顶栏宽度、输入框居中和工作台交互。
- **双 Tab**：① **`tool_results`（实时跟随）**：全宽单步详情 + 底栏 Slider（仅计 business `tool_call`，不含 `update_plan`/`tool_search`；手动拖动后 `pinned`）；② **`deliverables`（文件）**：版本切换、Markdown 悬浮目录 TOC、DOCX/PDF/XLSX/PPTX 结构预览、HTML 预览（含用户上传 HTML 附件）、**公开版本锁定分享**、**Zip 打包**与 **`export-pptx`**。

### 2.3 HTML 预览安全策略（`artifact-html-preview.constants.ts`）

| 场景 | `iframe sandbox` | 关键 CSP 与响应头 |
| --- | --- | --- |
| **Workbench 内部预览** | `allow-scripts allow-same-origin allow-popups` | `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; frame-ancestors 'self'` + `Referrer-Policy: no-referrer` + `Cache-Control: private, no-store` |
| **公开版本锁定分享** | **响应头强制 `sandbox allow-scripts allow-popups`**（**剥离 `allow-same-origin`**） | 同上，且 `img-src` / `font-src` 放行本域（加载 `/api/media/images/...`）；opaque origin 阻断访问同域 Cookie |

- **取舍说明**：放行 `script-src 'unsafe-inline'` 是为了支持单文件 HTML 落地页/PPT 内联交互脚本，同时用 `default-src 'none'` + `connect-src 'none'` 禁绝外链脚本与 `fetch`/XHR 外连；HTML 外壳注入 `<base target="_blank">`（禁 `allow-top-navigation`）。

## 3. 演进链路（来时路，简述）

| 阶段 | 之前做法 → 遇到问题 | 现网改法 → 效果 |
| --- | --- | --- |
| **工作台收敛** | 早期 4 Tab → C5 3 Tab（含 `调试上下文`）且无 `allow-scripts` → 调试 Tab 干扰用户，单页动效失效 | 移除 Context Tab 收敛双 Tab；放行 `unsafe-inline` + 公开分享剥离 `allow-same-origin` |
| **UX 扩展** | 状态耦合在 `app.tsx`；无移动端工作台/分享/Feedback | 抽离 `packages/agent-*`；上线 Bottom Sheet、赞/踩、Regenerate、Zip、公开分享、Usage Tab 与队列隔离 |

## 4. 测试入口

- **单测与集成**：`apps/web/src/**/*.test.ts(x)`、`apps/api/test/unit/files/files-preview-html.spec.ts`、`apps/api/test/integration/app.integration.spec.ts`。
