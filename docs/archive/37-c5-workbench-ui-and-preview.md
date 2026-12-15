# C5 Workbench UI 与安全预览

> **定位**：规范 Web 工作台（`WorkbenchShell`）的双 Tab 信息架构、Resizable/Slider/Bottom Sheet 交互布局，以及 Agent 生成/用户上传 HTML 预览与公开分享的双层浏览器安全隔离策略。

## 1. 架构与核心链路

```text
桌面端 (>768px): ResizablePanelGroup [ 会话区 (~40%) | Workbench (~60%, 持久化 pipishrimp.agent.split) ]
移动端 (<=768px): 全宽会话区 + Bottom Sheet (.mobile-workbench-sheet)

Workbench 双 Tab (WorkspaceView):
  ├─ tool_results (实时跟随): 顶部 ◀ ▶ + 主区单步详情 (Search/Fetch/Bash/JsonViewer) + 底栏 Slider (auto-follow / pinned)
  └─ deliverables (文件):     面包屑 + 版本 Select + 预览 (MD+TOC / Office-PDF-PPTX文本 / HTML iframe) + 分享/Zip/导出PPTX
```

- **核心模块**：`apps/web/src/features/agent/components/{agent-split-layout,workbench-views,deliverable-document-preview,artifact-share-dialog}.tsx`、`apps/web/src/features/agent/hooks/use-agent-split-layout.ts`、`apps/api/src/files/artifact-html-preview.constants.ts`。

## 2. 关键契约与硬参数

### 2.1 双 Tab 与 Slider 语义

- **`WorkspaceView`**：仅 `tool_results`（实时跟随）与 `deliverables`（文件），已移除原 `Context` 调试 Tab。
- **Slider 计数**：仅计入 business `tool_call`；`update_plan` 与 `tool_search` 不计入。用户手动拖动后进入 `pinned` 状态，新工具完成不强抢焦点，可点击「回到最新」恢复 `auto-follow`。
- **交付物预览矩阵**：
  - **Markdown / 报告**：支持悬浮目录 TOC 快速跳转标题。
  - **DOCX / PDF / XLSX / PPTX**：读取 `normalized` 正文渲染结构预览，并固定提示「下载的二进制文件为正式排版权威」。
  - **HTML（Agent 生成 & 用户上传）**：走 `<iframe sandbox>` + Host CSP；支持「在新窗口打开」、版本切换、**公开版本锁定分享**、**会话 Zip 打包**与 **`export-pptx`**。

### 2.2 HTML 预览安全隔离对比（`artifact-html-preview.constants.ts`）

| 场景 | `iframe sandbox` | 关键 `Content-Security-Policy` 指令 | 其他安全头 |
| --- | --- | --- | --- |
| **Workbench 内部预览**<br>(`ARTIFACT_HTML_PREVIEW_CSP`) | `allow-scripts allow-same-origin allow-popups` | `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'` | `Referrer-Policy: no-referrer`<br>`Cache-Control: private, no-store` |
| **公开版本锁定分享**<br>(`buildPublicArtifactHtmlShareCsp`) | **响应头强制 `sandbox allow-scripts allow-popups`**（**显式剥离 `allow-same-origin`**） | 同上，且 `img-src` / `font-src` 放行本域（加载 `/api/media/images/...` 缓存配图） | opaque origin 阻断访问同域 Cookie/API |

## 3. 关键工程取舍与边界坑点

1. **为什么 Workbench 放行 `script-src 'unsafe-inline'`**：单文件 HTML 落地页/PPT 依赖内联脚本实现 scroll/reveal 动效；若禁用则预览与下载本地打开不一致。通过 `default-src 'none'` + `connect-src 'none'` 禁绝外链脚本与 `fetch`/XHR 外连作为纵深防御。
2. **为什么不改用 `srcdoc` / `blob:`**：`blob:` 无法附带 API 响应头级 `CSP` 与 `Referrer-Policy: no-referrer`，坚持使用同源 Host URL（换版本时以 `key={artifactId}` 防止 iframe 缓存旧文档）。
3. **HTML 外壳 `<base target="_blank">`**: 配合 `allow-popups`（禁 `allow-top-navigation`），点击外链在新标签打开，防止 iframe 内整页跳转到钓鱼站。

## 4. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **C5-A/B**<br>2026-09 | 旧版 4 Tab；HTML preview 返回纯 Markdown 且无 CSP | 难以预览网页排版；缺脚本/外连隔离 | 收敛为 `tool_results`/`deliverables`/`Context`；HTML 读 `original` + CSP + sandbox | 打通安全 HTML 交付预览闭环 |
| **UX 精简**<br>2026-11 ~ 12 | 保留 `调试上下文` Tab；`<1280` 仅分段切换；无分享/打包 | 调试 Tab 干扰终端用户；小屏交互局促；缺分享/打包 | **移除 Context Tab** 收敛双 Tab；`<=768px` 切 Bottom Sheet；新增公开分享、Zip、PPTX 导出与 TOC | 界面聚焦，补齐移动端与分享交付体验 |

## 5. 配置与测试入口

- **单测与集成**：`apps/api/test/unit/files/files-preview-html.spec.ts`、`apps/api/test/integration/app.integration.spec.ts`。
