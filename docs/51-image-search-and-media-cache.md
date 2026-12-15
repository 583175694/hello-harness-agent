# 51. 图片搜索与同源媒体缓存（`image_search`）

> **定位**：为聊天 Markdown、正式报告、HTML 交付物与 AI PPT 提供统一的免版权图片检索与同源缓存分发；不覆盖 AI 生图或分布式对象存储同步。

## 1. 架构与核心链路

```text
image_search(query, orientation?, color?, count?)
  └─> ImageSearchService（10min 内存缓存 + 多源优先级路由 & CJK 优先重排）
        ├─> PexelsImageProvider / PixabayImageProvider / BochaImageProvider
        └─> ImageMediaCacheService（并发下载去重 + inflight 锁 + .tmp 原子写盘）
              └─> <ARTIFACT_ROOT>/media-cache/images/<provider>-<id>.<ext>
                    └─> ImageMediaController (@Public GET /api/media/images/:fileName)
```

- **核心模块**：`apps/api/src/tools/image-search.tool.ts`、`apps/api/src/image-search/{image-search.service,image-media-cache.service,image-media.controller,image-search.constants}.ts`、`apps/api/src/image-search/providers/{pexels,pixabay,bocha}-image.provider.ts`。

## 2. 关键契约与硬参数

| 项 | 现网契约 / 默认值 | 说明 |
| --- | --- | --- |
| **入参** | `query`(≤200) / `orientation`(`landscape\|portrait\|square`) / `color`(≤32) / `count`(默认 3, 上限 5) | `ToolBatchScheduler` 支持只读 4 并发与 Run 级幂等去重 |
| **超时** | `toolTimeoutMs = 25_000` / `providerTimeoutMs = 10_000` / `downloadTimeoutMs = 10_000` | 见 `IMAGE_SEARCH_LIMITS` |
| **下载与缓存** | `downloadConcurrency = 3` / `maxImageBytes = 8 MiB` / `searchCacheTtlMs = 10min`（上限 200 条） | 拉取 `count + 2` 候选冗余防单张下载失败 |
| **安全文件名** | `/^[a-z0-9-]+-[a-zA-Z0-9_-]{1,80}\.(?:jpg\|jpeg\|png\|webp)$/` | 防路径穿越；`nosniff` + `public, max-age=86400, immutable` |
| **图源优先级** | `IMAGE_SEARCH_PROVIDERS = "pexels,pixabay,bocha"` | 主源失败自动降级次源、候选不足自动补位 |

## 3. 关键工程取舍与边界坑点

1. **为什么做同源缓存代理而不是直接返回外链**：① HTML 预览强约束 `img-src 'self' data:`，外链会被 CSP 拦截；② Pixabay 临时链接约 24h 过期且海外 CDN 国内延迟高；③ 后续 PPTX 导出内联直接复用本地缓存文件，一举四得。
2. **Streamdown 图片 hover 蒙版错位修复**：前端 `.markdown-content img` 设 `max-height: 320px` 时需把 `max-width` 上移到 `[data-streamdown='image-wrapper']` 并令内层 `<img>` 为 `width: 100%; object-fit: cover`，避免右侧多出灰色蒙版。
3. **部署边界**：媒体缓存落在本地 `<ARTIFACT_ROOT>/media-cache/images/`，多实例部署需挂载共享存储卷或切至 COS。

## 4. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **初版**<br>2026-12-10 | 仅接入 Pexels + Pixabay（`pexels,pixabay`）；无统一搜图工具 | 中文长尾查询在海外图库召回弱；外链在 HTML CSP 下裂图 | 抽象 `ImageSearchProviderAdapter` + 同源缓存 `/api/media/images/:fileName` | 打通聊天/报告/HTML/PPT 全链路配图且不被 CSP 拦截 |
| **图源扩展**<br>2026-12-14 | 仅海外图库 | 中文场景与国内连通性受限 | 新增 `BochaImageProvider`，默认顺序升为 `pexels,pixabay,bocha` 且识别 CJK 查询重排优先级 | 提升中文查询命中率与国内可用性 |

## 5. 配置与测试入口

- **环境变量**：`IMAGE_SEARCH_PROVIDERS`、`PEXELS_API_KEY`、`PIXABAY_API_KEY`、`BOCHA_API_KEY`（见 `.env.example`）。
- **单测**：`apps/api/test/unit/image-search/*.spec.ts`、`apps/api/test/unit/tools/image-search.tool.spec.ts`、`apps/web/src/components/markdown-content.test.tsx`。
