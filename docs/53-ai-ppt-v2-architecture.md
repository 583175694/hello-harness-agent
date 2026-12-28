# 53. AI PPT v2 架构与双路径导出管线

> **定位**：替代早期单一 `deck-plan.json` 方案（见 [archive/48-ai-ppt-industry-research.md](./archive/48-ai-ppt-industry-research.md)），提供 **`deckPlan` 模板填充** 与 **`htmlFileId` 自定义 16:9 HTML → PPTX** 双路径导出、VLM 视觉审校与前端模板库。

## 1. 架构与核心链路

```text
路径 A（结构化模板）：ppt_export(deckPlan)
  └─> @harness/ai-ppt buildDeck() → 6 种标准版式 + 3 套主题 → HTML + PPTX

路径 B（自定义排版）：create_file(contentMode="html") → ppt_export(htmlFileId)
  └─> @harness/ai-ppt exportHtmlFile() → DOM 兼容预处理 + SVG 光栅化 + 媒体内联 → PPTX

前端一键导出：POST /api/agent/artifacts/:artifactId/export-pptx → html-to-pptx.ts → .pptx
```

- **核心包与模块**：`packages/ai-ppt/src/{pipeline,data,charts,export,preflight,render,verify}/`、`packages/bundled-skills/skills/ai-ppt-html/`、`apps/api/src/tools/ppt-export.tool.ts`、`apps/api/src/artifacts/{html-to-pptx,ppt-visual-critic}.ts`、`apps/web/src/features/agent/components/ppt-template-gallery.tsx`。

## 2. 关键契约与硬参数

| 项 | 现网契约 / 实现 | 说明 |
| --- | --- | --- |
| **工具归属** | `ppt_export` 属于 **Delivery Phase**，`timeoutMs = 180_000` | `bash.tool.ts` 拦截 `python-pptx`，强制走 `ai-ppt-html` + `ppt_export` |
| **3 套内置主题** | 松墨咨询研究（`field-study`）、原物产品发布（`object-launch`）、蓝印经营季报（`quarterly-review`） | `packages/ai-ppt/src/data/themes.ts` 注册主题，`premium-guidance.ts` 提供专属排版要求 |
| **首页预览** | 选择模板打开逐页预览，确认后应用。取消保留原选择。自由风格直接选用 | 每套 10 页静态 WebP，来自同名样稿。预览不请求模型，也不限定生成页数 |
| **图表与图片** | `src/charts/{render-svg-chart,render-svg-diagram,icons,materialize}.ts` + `rasterize-svgs.ts` + `inline-media-images.ts` + `prepare-images.ts` | SVG 转光栅保兼容；联动 `image_search` 本地媒体缓存内联 |
| **DOM 与导出后处理** | `composite-borders.ts`、`dom-compat-fixes.ts`、`pseudo-counters.ts`、`text-fit-fixes.ts`、`postprocess-pptx.ts` | 兼容 WPS / PowerPoint 排版差异 |
| **预检与 Critic** | `preflight/{f0-env,f1-static,f1-overflow,lint-html,visual-audit}.ts` + `ppt-visual-critic.ts`（`deepseek-flash` VLM, `15_000ms` 超时） | 硬门禁未过返回 `status=degraded`（不伪报成功） |

自由风格（`freestyle`）不注入模板要求。已下线的主题不再提供专属指引，历史成品可继续查看，重新渲染未知主题的结构化计划会回退到默认样式。

## 3. 关键工程取舍与边界坑点

1. **为什么保留 `deckPlan` + `htmlFileId` 双路径**：`deckPlan` 确定性高、适合常规汇报；但复杂咨询/对比/自定义图表版式难以塞进 6 种固定模板，开放 `htmlFileId` 让模型用 `ai-ppt-html` Skill 自由写 16:9 HTML 再转 PPTX，兼顾可控性与上限。
2. **Critic 非阻塞降级**：`runPptVisualCritic` 在未配置 `OPENAI_API_KEY`、设 `PPT_VISUAL_CRITIC_ENABLED=0` 或上游超时（15s）时返回 `{ skipped: true }`，不阻塞导出主链路。
3. **已知待优化**：用户反馈（[#13](./agent-design-issues.md)）当前部分生成结果仍有左上角大标题同质化倾向，后续需继续丰富版式与语言组织多样性。

## 4. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **v1 调研**<br>2026-11 | 冻结“仅 `deck-plan.json` 唯一真相源，严禁自由写 HTML” | 6 种版式覆盖不了复杂页面；无图源与 SVG 图表支持 | 升级为 `deckPlan` + `htmlFileId` 双路径 + 12 主题 + `ai-ppt-html` Skill | 兼具模板稳定性与自由排版上限 |
| **v2 深化**<br>2026-12 | 导出直调 `dom-to-pptx`，缺媒体内联与视觉审计 | 外链图片跨域失败、SVG 在 WPS 失真、文字溢出难发现 | 增加 `inline-media-images`、`rasterize-svgs`、DOM 修复、`postprocess-pptx` 与 VLM Critic | 显著提升 PPTX 导出保真度与跨软件兼容性 |

## 5. 配置与测试入口

- **环境变量**：`PPT_VISUAL_CRITIC_ENABLED`（设为 `0` 关闭 VLM 审校）、`OPENAI_API_KEY`。
- **E2E 与校验脚本**：`scripts/ai-ppt-e2e.mts`、`scripts/ai-ppt-e2e-docker.sh`、`scripts/ppt-unpack-check.py`、`packages/ai-ppt` 单测。
- **维护预览**：构建 `@harness/ai-ppt` 后，在仓库根目录执行 `node scripts/ppt-gallery.mjs`。用 Chrome 和 ImageMagick 从三套样稿生成 WebP 和页数清单，一并更新前端资源。
- **验证设计与导出**：`scripts/ppt-live.mjs` 使用真实模型和模拟简报，`scripts/ppt-fidelity.mjs` 对照 HTML、转换副本与 LibreOffice 回渲结果。像素误差只反映同一份稿件的画面差异，还需核对内容、缺字和图表。历次调研与实测见[归档索引](./archive/README.md)。
