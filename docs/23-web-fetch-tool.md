# Web Fetch Tool（公开网页与 PDF 有界读取）

> **定位**：批量抓取 1–5 个公开 HTTP/HTTPS URL，通过 SSRF/DNS Guard、Node 原生 `fetch`、正文提取（HTML/JSON/PDF）与字符 n-gram 排序返回可定位的抽取式原文片段；**不**执行页面 JS（动态页面走 Sandbox `agent-browser`）。

## 1. 架构与核心链路

```text
web_fetch({ urls: string[], query?: string })
  └─> WebFetchService
        ├─> WebFetchUrlGuard        (协议/私网/metadata/DNS/逐跳重定向 SSRF 校验)
        ├─> WebFetchCache           (进程内 LRU: 15min TTL / 32 MiB 上限)
        ├─> CrawleeWebContentFetcher (Node 原生 fetch / undici, 10s 超时, 并发 3)
        ├─> 内容提取：HtmlContentExtractor (JSDOM + Readability + Turndown)
        │             PdfContentExtractor  (pdf-parse, 10 MiB / 60 页 / 15s)
        │             JSON / text/plain 直通规范化
        └─> DocumentQualityGate → PassageChunker → PassageRanker (n-gram, 含跨语种 3 片段降级)
```

- **核心模块**：`apps/api/src/web-fetch/{web-fetch.service,web-fetch.constants,web-fetch-url.guard,crawlee-web-content.fetcher,html-content.extractor,pdf-content.extractor,web-fetch.cache,passage-chunker,passage-ranker,document-quality.gate}.ts`。

## 2. 关键契约与硬参数（`WEB_FETCH_POLICY`）

| 参数 | 现网值 | 说明 |
| --- | --- | --- |
| `urls` / `maxConcurrency` / `maxRedirects` | `1–5` / `3` / `5` | 单个 URL 失败不丢弃同批成功结果 |
| `toolTimeoutMs` / `transportTimeoutMs` | `45_000ms` / **`10_000ms`** | 最多重试 `1` 次（4xx/安全拒绝不重试）；标准 Chrome UA |
| `allowedContentTypes` | `text/html`, `application/xhtml+xml`, `text/plain`, **`application/json`**, **`application/pdf`** | 其余二进制/音视频直接拒绝 |
| `maxResponseBytes` / `maxPdfResponseBytes` | `5 MiB` / **`10 MiB`** | PDF 最多 `60` 页、`15_000ms` 解析超时 |
| `maxPassageCharacters` / `maxTotalPerCall` | `2_000` / `24_000` code points | 单文档最多 6 个 Passage；含 W3C quote + position Locator |
| `minimumRelevanceScore` / 降级片段 | `0.04` / **`fallbackExcerptMaxPassages = 3`** (`0.001`) | 跨语种未命中时降级返回代表性片段，防误杀 |
| 缓存 (`WebFetchCache`) | `15min` TTL / `32 MiB` UTF-8 | 仅存规范化 Markdown，不进 DB / SSE / Memory |

## 3. 关键工程取舍与边界坑点

1. **为什么弃用 `@crawlee/http` / `got-scraping` 改用 Node 原生 `fetch`**：`got-scraping` 在部分连接异常场景会阻塞 Node 事件循环导致全站假死（`03c3a3f`）；切为原生 `fetch` + `AbortSignal` 硬超时后彻底解决，`CrawleeWebContentFetcher` 仅暂保留类名。
2. **Evidence Grounding 与反幻觉**：仅凭标题或未读正文的摘要不允许模型编造细节；配合系统级 `evidenceScope` 门禁引导诚实拒答（见 [agent-design-issues.md](./agent-design-issues.md) `#11`）。

## 4. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题（证据） | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **V1 初版**<br>2026-08 | Crawlee `HttpCrawler`、20s 超时、仅 HTML/TXT、无跨语种降级 | 依赖第三方 MCP fetch 极慢（75.9s）；20s 超时过长；跨语种全空 | 打开内置 `web_fetch`，扩 `application/json`，调为 6s→10s + Chrome UA + 3 片段降级 | 响应提速至 0.2–1.2s，解决误杀问题 |
| **PDF 与原生化**<br>2026-11 ~ 12 | `@crawlee/http` + 拒绝 PDF | `got-scraping` 冻结事件循环；在线财报/论文 PDF 无法读取 | 改用 **Node 原生 `fetch`** + `PdfContentExtractor`（10 MiB / 60 页） | 消除主线程阻塞，打通在线 PDF 读取 |

## 5. 配置与测试入口

- **单测**：`apps/api/test/unit/web-fetch/*.spec.ts`、`apps/api/test/unit/tools/web-fetch.tool.spec.ts`。
