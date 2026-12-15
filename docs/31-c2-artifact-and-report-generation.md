# C2 Artifact & Report Generation（产物、报告、版本与分享）

> **定位**：规范 Agent 生成物（`create_file` / `create_report` / `ppt_export`）的持久化、多格式渲染、线性不可变版本链（`ArtifactSeries`）、公开版本锁定分享与批量打包下载；不涵盖在线协同编辑或分支/合并。

## 1. 架构与核心链路

```text
Model (create_file / create_report / ppt_export)
  └─> FilesService / FileStorage (local artifacts/ 或 COS)
        ├─ originalKey    (HTML/PDF/DOCX/XLSX/PPTX 原始二进制或 UTF-8 HTML)
        └─ normalizedKey  (供 read_file / search_file 与文本预览的规范化文本)
              └─> ArtifactsService (直接调用 PrismaService)
                    ├─ ArtifactSeries (linear versionNumber, currentArtifactId)
                    ├─ Report (create_report 专属结构化记录)
                    └─ ArtifactShare (token → 不可变 artifactId 公开 HTML 分享)
```

- **核心模块**：`apps/api/src/tools/{file-create,report-create,ppt-export}.tool.ts`、`apps/api/src/artifacts/{artifacts.controller,public-artifact-shares.controller,artifacts.service,zip-builder,html-to-pptx,ppt-visual-critic}.ts`、`apps/api/src/files/{generated-file.renderer,artifact-html-preview.constants}.ts`。

## 2. 关键契约与硬参数

### 2.1 多格式渲染与 `create_file` 契约

| 格式 (`fileKind`) | 输入源 (`contentMode`) | 渲染器 (`renderGeneratedFile`) | 预览与下载行为 |
| --- | --- | --- | --- |
| `markdown` / `text` / `json` | UTF-8 文本 | 原样保存 + normalized | Preview 返回 `text/plain`；Download 返回原文件 |
| `html` | `markdown`（默认转受控 HTML）或 **`html`**（原生单页，允许 inline script/style，禁外链 script） | `generated-file.renderer.ts`（注入 `<base target="_blank">`） | Preview 返回 `original` + `text/html` + CSP（见 [37](./19-agent-frontend.md)） |
| `pdf` / `docx` / `xlsx` | Markdown 源 / `sheets/rows` JSON | Playwright PDF / `docx` / `exceljs` | Preview 返回 normalized 文本预览；Download 返回真实二进制 |
| `pptx` | `deckPlan` 或 `htmlFileId`（走 `ppt_export`） | `@harness/ai-ppt`（见 [53](./53-ai-ppt-v2-architecture.md)） | 支持 Workbench `POST .../export-pptx` 直接导出 |

### 2.2 线性版本链（C2-D）与核心路由

- **版本机制**：`ArtifactSeries` 维护 `currentArtifactId` 与单调递增 `versionNumber`；`create_file` 支持同文件名/同系列原地迭代新版，`revise` / `restore` 通过乐观并发校验 `expectedCurrentArtifactId`，历史版本**不可变**（`restore` 生成新版本号而非回滚覆盖）。
- **核心路由**：
  - `GET/POST/DELETE /api/agent/artifacts/:artifactId/share` — 创建/查询/吊销版本锁定分享。
  - `GET /api/public/shares/:token` & `.../content`（`@Public()`）— 匿名访问分享元信息与 HTML 正文；响应头走 `buildPublicArtifactHtmlShareCsp`（显式 `sandbox allow-scripts allow-popups`，**剥离 `allow-same-origin`**）。
  - `GET /api/agent/artifacts/sessions/:sessionId/bundle` — 会话全部最新交付物 Zip 打包下载（`zip-builder.ts`）。
  - `POST /api/agent/artifacts/:artifactId/restore`、`POST .../export-pptx`、`GET .../preview`、`GET .../download`。

## 3. 关键工程取舍与边界坑点

1. **Preview 与 Download 同源字节一致**：HTML preview 强制读取 `originalKey` 而非 `normalizedKey`，避免“预览和下载两套内容”；但 Office/PDF 在线仅展示 normalized 结构文本，并提示下载二进制为排版权威。
2. **公开分享的安全隔离**：Workbench 内部预览保留 `allow-same-origin` 以支持同源能力；而匿名公开分享必须通过响应头 CSP 剥离 `allow-same-origin` 形成 opaque origin，防止分享页脚本读取访问者同域 Cookie，同时放行 `/api/media/images/...` 缓存配图。
3. **无独立 `ArtifactRepository`**：`ArtifactsService` 直接通过 `PrismaService` 事务维护 `Artifact`、`ArtifactSeries`、`ArtifactShare`、`Report`。

## 4. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **C2-A/B/C**<br>2026-09 | 仅支持单次新建文本/Markdown，无多格式二进制交付 | 汇报/表格/排版类任务只能输出纯文本 | 统一 `create_file` 多格式渲染 + `create_report` 结构化持久化 | 打通 MD/HTML/PDF/DOCX/XLSX 交付闭环 |
| **C2-C+ / D**<br>2026-09 | 仅 Markdown→HTML；修改产物只能新建同名文件 | 单页交互页无法写定制 CSS/动效；改稿丢版本链 | 增加 `contentMode: 'html'`、`ArtifactSeries` 与原地版本迭代/restore | 支持单页富排版与线性无损版本演进 |
| **C2-E**<br>2026-12 | 交付物只能单文件下载、无法对外匿名分享 | 多文件带走繁琐、HTML 报告无法发给外部查看 | 新增 Zip 打包、公开版本锁定 HTML 分享（opaque origin CSP）与 `export-pptx` | 补齐交付物分享、打包与演示导出闭环 |

## 5. 配置与测试入口

- **常量与安全策略**：`apps/api/src/files/artifact-html-preview.constants.ts`。
- **测试**：`apps/api/test/integration/app.integration.spec.ts`、`apps/api/test/unit/artifacts/`、`apps/api/test/unit/files/`。
