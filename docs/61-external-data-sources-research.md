# 61. 外部数据源首轮选型与只读实测

2026-12-31 · [待办清单](./56-agent-gap-todolist.md) · [核心路线图](./00-agent-core-roadmap.md)

> 后续在[本地 OpenSandbox 中复测](./62-opencli-opensandbox.md)，公众号链接读取结果与本机不同，容器接入请参考复测记录。

本轮优先验证用户给出链接能否读取内容，以及 Agent 能否自行发现内容。所有真实请求使用本机网络和新的匿名浏览器环境或匿名 Python 客户端。没有接入个人账号、安装浏览器扩展或部署生产服务。单次样本可以证明路径可行，不能估计成功率。

## 1. 选型结论

| 平台 | 真实结果 | 建议 |
| --- | --- | --- |
| B 站 | 搜索首屏 42 项，40 个不同视频和 2 个课程卡片。用第一条视频继续读取详情与评论成功，字幕要求登录 | 优先做搜索、详情、评论。复用 bilibili-cli 数据层或修正 OpenCLI 的混合列表处理 |
| 公众号 | 6 个链接均生成 Markdown。两篇长图文有实质正文，另有短文本、图片、音视频样本。搜狗微信搜索要求验证 | 先接指定链接。识别内容类型，搜索与持续订阅分开验收 |
| 抖音 | 两个公开视频 ID 中一个成功读取详情，同一条取到 3 条评论。另一个详情为空。搜索进入验证码页 | 对指定链接试用 OpenCLI，保留空结果和受限状态，暂不承诺关键词监控 |
| 小红书 | 访问探索页后返回网络风险提示，适配器报告 AUTH_REQUIRED，未取得搜索结果 | 保留授权验证项。暂不能承诺搜索、笔记详情或评论可用 |

## 2. 五个仓库的复用边界

| 源码快照 | 关注路径 | 结论 |
| --- | --- | --- |
| [OpenCLI](https://github.com/jackwener/OpenCLI/tree/bf43f06) · Apache-2.0 | src/registry.ts、execution.ts、runtime.ts、browser/cdp.ts、clis/ | 重点复用只读命令和结果解析。抖音 detail.js 附有单独的 MIT 署名文件 detail.LICENSE |
| [xiaohongshu-mcp](https://github.com/xpzouying/xiaohongshu-mcp/tree/7f0fe84) · Apache-2.0 | routes.go、service.go、cookies/cookies.go、xiaohongshu/search_ready.go | /mcp 使用 Streamable HTTP。服务每次搜索创建并关闭浏览器，默认从进程配置决定登录文件。协议与现有 C4 匹配，多用户场景需按连接隔离浏览器和存储 |
| [Douyin_TikTok_Download_API](https://github.com/Evil0ctal/Douyin_TikTok_Download_API/tree/e3d6e21) · Apache-2.0 | src/dtk/mcp/tools.py、mcp/http.py、platforms/douyin/adapter.py | 可评估独立服务。MCP 提供视频、作者作品和一级评论等工具。抖音搜索未注册，不能从 TikTok 能力或接口常量推断支持 |
| [bilibili-cli](https://github.com/jackwener/bilibili-cli/tree/ad2b4d8) · Apache-2.0 | bili_cli/client.py、auth.py、payloads.py | 匿名实测直接调用 client.py。其搜索返回上游原始列表，调用方需按类型过滤、去重。不要在共享服务使用默认浏览器凭据发现逻辑 |
| [we-mp-rss](https://github.com/rachelos/we-mp-rss/tree/2b02560) · MIT 文本 | core/wx/model/weread_mp.py、driver/wxarticle.py、jobs/mps.py、apis/rss.py | 借鉴文章标识转换、正文提取、订阅和去重。微信读书列表依赖登录和上游收录。此次仅复用公开测试链接，未验证授权同步 |

实际执行了 OpenCLI 和 bilibili-cli 的读取路径。其余三个项目做了源码审查，没有启动它们的服务端或验证 MCP 握手。各仓库许可证只说明代码使用条件，账号授权和内容使用范围需单独核实。

## 3. OpenCLI 调用链与实测

命令通过 cli() 注册站点、参数、读写属性、浏览器策略和处理函数。executeCommand 负责参数校验、浏览器会话、预导航及执行。runtime.ts 默认使用 Browser Bridge，也支持显式配置 CDPBridge。本轮通过临时 Chromium 验证了原生 CLI 的 CDP 路径，不依赖个人 Chrome 或扩展。每次测试单独隔离会话。生产使用需要另验云端网络和运行环境。

- **小红书**。[search.js](https://github.com/jackwener/OpenCLI/blob/bf43f06/clis/xiaohongshu/search.js) 优先从探索页发起站内搜索，检查登录状态和结果页，随后滚动收集笔记。实测尚未到收集阶段。页面显示网络风险，不能认定登录即可解决。详情命令需要完整笔记链接，不能只保留展示标题。
- **抖音**。[search.js](https://github.com/jackwener/OpenCLI/blob/bf43f06/clis/douyin/search.js) 等待网页视频卡片，15 秒后超时，页面标题为验证码中间页。详情与评论由独立命令读取。样本 7126745726494821640 未返回详情，原因未定。[另一条视频](https://www.douyin.com/video/7697274002573872394) 通过原生命令返回 1 条详情和 3 条评论。仅验证一级评论。
- **公众号**。[搜索](https://github.com/jackwener/OpenCLI/blob/bf43f06/clis/weixin/search.js) 使用搜狗微信，实测被验证页拦截。[下载](https://github.com/jackwener/OpenCLI/blob/bf43f06/clis/weixin/download.js) 检查目标链接、页面状态和正文，交给 article-download.ts 转为 Markdown。关闭图片下载后，[样本一](https://mp.weixin.qq.com/s/0Bzw7AY754tDT9anJtsSCw)与[样本二](https://mp.weixin.qq.com/s/z51LqW6rEE7uqUMGARPElA)分别生成 3.8 KB、2.4 KB 文件。其他样本中一篇仅有图片链接，音视频只读到简短文字。导出成功不保证读到了媒体内容。
- **B 站**。[search.js](https://github.com/jackwener/OpenCLI/blob/bf43f06/clis/bilibili/search.js#L38-L70) 先截取请求数量，再校验每条 BV 号和标题。搜索“扫地机器人”时第三条为无 BV 号的 ketang 课程，导致前三条整体报错。将同一份响应在内存中过滤课程后重放，得到 3 个有效 BV 号。建议先筛选视频类型，再校验、去重和截断，保留异常项统计。[首条视频](https://www.bilibili.com/video/BV1bgpE6ZE2o/) 的 OpenCLI 详情有 25 个字段，评论返回 1 条。bilibili-cli 对同一 BV 号验证了详情匹配，返回 3 条一级评论。两条路径都未获得匿名字幕。评论样本数不代表评论总数。

## 4. 接入建议与验收

1. 先将 B 站搜索和链接读取、公众号正文、抖音指定视频详情与一级评论做成有限的只读工具。用服务端允许列表限定站点、命令和参数，禁止将任意 CLI、输出路径、浏览器调试端口交给模型。
2. 沿用[网页质量检查](../apps/api/src/web-fetch/document-quality.gate.ts)和来源引用。正文不足、图文仅有图片、登录、平台验证、解析异常和真实空结果分别反馈。遇到平台验证暂停，避免重复重试。记录平台、内容 ID、原链接、抓取时间、分页状态和采样数量。
3. 需要账号时按用户与连接隔离浏览器、缓存和授权状态。验证撤权后不能读取旧内容。小红书需在用户授权环境验证搜索到详情、评论的连续访问。公众号订阅需对照已知更新时间检查漏文和重复。
4. 上线前用目标云端出口复测，覆盖失效链接、混合搜索结果、空评论、媒体文章、登录过期与跨用户隔离。保留固定样本测试，避免站点更新导致静默返回空数据。

## 5. 本地复核

五个浅克隆和实验脚本位于仓库根目录的 artifacts/external-sources/，由 Git 忽略。OpenCLI 使用 Node 22.22.2，npm ci 禁用安装脚本，tsc 编译通过。使用独立 HOME 后，四个平台 69 个测试文件、1,243 个用例全部通过。这些是上游适配器测试，不代表线上可用率。

| 本地文件 | 复核内容 |
| --- | --- |
| tests2.log | 四个平台 Vitest 汇总 |
| smoke.mjs | 匿名浏览器直接运行适配器。首轮简化页面接口没有执行部分函数字符串，已补上 wrapForEval，B 站以原生命令与重放为准 |
| native.mjs、check.log | 原生 OpenCLI 和临时 CDP 浏览器的 B 站与抖音复测 |
| confirm.mjs、confirm.log | 同一份 B 站响应过滤前后对照，及公众号媒体样本 |
| wx.mjs、wx.log | 两篇公众号长图文检查 |
| paired.py、paired.log | bilibili-cli 锁文件环境中的搜索、详情、评论和字幕。末尾为匿名字幕鉴权异常 |
