# 62. OpenCLI 在 OpenSandbox 中的实测与浏览器接管

2026-12-31 · [本机基线与源码选型](./61-external-data-sources-research.md) · [沙箱设计](./33-c3-agent-sandbox-cloud-execution.md)

**本地 OpenSandbox 已能运行 OpenCLI，浏览器控制权可以往返切换。** 本次验证到容器内的模拟交接。没有使用真实账号，没有实现 Web 工作台到沙箱的接管网关，也未在生产网络测试。

## 复测环境

本机运行中的 OpenSandbox Server（127.0.0.1:28473），按[现有 Dockerfile](../dev/opensandbox-local/Dockerfile.harness-sandbox-browser)构建 harness-sandbox-browser:local（镜像 ID 前缀 8fa95b453bf0）。由项目 OpenSandboxProvider 创建临时实例，1 CPU、2 GiB 内存、Linux arm64、Chromium 156、Node 20.20.2、agent-browser 0.38.1。通过文件 API 上传本地编译的 OpenCLI 2.2.0（bf43f06）及运行依赖，未改线上配置和镜像。安装 agent-browser 时 npm 警告其声明要求 Node 24 及以上。本次流式交互正常，版本兼容性仍需纳入镜像回归。

容器使用默认拒绝的出网策略。每个平台单独创建匿名 Chromium 配置目录，通过 Provider 显式传入站点及相关静态资源域名，按命令临时放行。未走聊天界面的工具分发或真实生产出口。测试后已销毁临时实例。未记录登录二维码和账号凭证。

## 实测矩阵

统一搜索词为“扫地机器人”。表内均为单次样本，不能推算平台覆盖率。

| 平台 | 结果 | 接入判断 |
| --- | --- | --- |
| B 站 | 原始搜索报错。同一响应的前三条含一项 ketang 课程，先过滤课程再解析返回 3 个 BV 号。[视频](https://www.bilibili.com/video/BV1bgpE6ZE2o/)详情 25 个字段、1 条评论。字幕 AUTH_REQUIRED | 详情和评论可试接，搜索先修正类型过滤。过滤只在内存重放中验证，未改上游 |
| 抖音 | [指定视频](https://www.douyin.com/video/7697274002573872394)详情 1 条、评论 3 条，搜索停在验证码中间页 | 可试接链接读取，未验证关键词发现 |
| 微信公众号 | [文章一](https://mp.weixin.qq.com/s/0Bzw7AY754tDT9anJtsSCw)不等待验证，[文章二](https://mp.weixin.qq.com/s/z51LqW6rEE7uqUMGARPElA)按默认值等待 15 秒，均要求环境验证。搜狗微信搜索也受限 | 两篇在本机有正文。容器两次导出的进程退出码均为 0，外层 ok 为 true，行内 status 却为 failed。必须再检查行状态、实际文件与正文质量，不能报告已读取 |
| 小红书 | 搜索落在 website-login/error，未获得笔记 | 暂不计为可用。登录页可达不能证明问题能靠登录解决 |

## 容器内交接实验

1. OpenCLI 的 CDPBridge 打开沙箱内仅监听回环的测试页，记录目标标签页 ID，断开自动化连接并保持 Chromium 运行。
2. 初次仅运行 agent-browser connect，后续独立命令读到 about:blank，虽有画面却无法操作目标页。复测对每次调用都显式传递同一 --cdp 端口，并核对标签页 ID 和页面来源，解决误连。
3. 使用模拟用户的容器内 WebSocket 客户端接收画面，向测试按钮发送鼠标点击和 Enter。只有两个输入依次生效才会写入测试页 sessionStorage 并将标题变为 Accepted。收到 5 帧，首帧元数据尺寸 1280 × 720。
4. 关闭 WebSocket 并执行 stream disable，确认流已停用。OpenCLI 重新连接读到 Accepted，再次导航仍为 Accepted，目标 ID 一致。只证明同一标签页内控制交还和状态延续，未测试重启后保留登录。
5. 独立访问三处公开登录页。B 站和抖音检测到扫码提示与候选元素，小红书检测到登录文字和输入框，未检测到扫码元素。没有扫码、输入凭证或核验真实账号。

## 浏览器接管设计

### 现有能力和边界

- [OpenCLI 的站点授权命令](https://github.com/jackwener/OpenCLI/blob/bf43f06/clis/_shared/site-auth.js)为三个站点注册 login 和 whoami。login 被标记为写操作，默认等待 300 秒，每 2 秒检查一次。B 站打开 passport.bilibili.com，小红书和抖音分别打开 creator.xiaohongshu.com 和 creator.douyin.com。后两者还需用实际的普通站点只读操作复核权限。公众号的文章下载、搜狗搜索和公众号后台各有自己的会话。
- 项目镜像固定 [agent-browser 0.38.1](https://github.com/vercel-labs/agent-browser/blob/v0.38.1/docs/src/app/streaming/page.mdx)。其 WebSocket 支持画面和鼠标、键盘、触摸输入。OpenCLI 可通过 CDP 操作同一 Chromium。接管期间应让自动化连接退出，避免它同时导航或读页面。
- [现有 Provider](../apps/api/src/sandbox/opensandbox.provider.ts) 在命令执行前后临时增删出网规则。当前命令通过 URL 提取主机，单独执行 opencli 命令不会自动涵盖页面依赖域名。授权等待期应给独立的浏览器连接保留限定站点的网络许可，结束、超时或撤销时回收。不同连接并发时不能相互删规则。
- 现有 [Session 浏览器标识](../apps/api/src/sandbox/sandbox-shell-env.ts) 可用于定位浏览器。Session 内 Agent 还可以执行任意获准的 shell 和后台任务，单靠暂停模型或命名浏览器无法防止其他进程读取授权页面。真实账号的浏览器应由可信服务独占，和可编程工作区隔离。

### 推荐交互

1. 工具报告需要登录、平台验证或网络受限。对于网络限制，只提示原因，不反复请求。用户明确选择连接后，打开对应站点。
2. Host 校验用户、连接、会话和任务，暂停自动化，签发一次性短时接管凭证。Web 在工作台显示站点域名、倒计时、交还和取消按钮。由 Host 转发画面和限定的输入事件，前端不接触 CDP、沙箱密钥或通用命令接口。
3. 用户扫码或在远程页面内输入。敏感阶段关闭模型观察、截图归档、输入日志和轨迹记录。不得将二维码或验证码写入聊天历史。客户端断线仍保持暂停，超时即终止。
4. 用户点击“完成并交还”后，先关闭接管连接并作废凭证，再恢复只读身份探测。用原任务的目标页面核验一次权限，成功后续跑。取消则销毁临时浏览器。若未来支持保存登录，单独征得用户授权，按用户和连接隔离，提供撤销入口。

## 本地证据

Git 忽略的 artifacts/external-sources/ 中保留本轮脚本与脱敏汇总。os.ts 为 Host 侧 Provider 调用，run.mjs 为容器内站点检测，handoff.mjs 为模拟交接。os-create.log 记录版本，os-run.log、os-replay.log、os-wx.log 分别记录四站首轮、B 站混合结果重放和微信默认等待复测。os-preview.log 记录登录入口特征，os-key.log 记录最终控制交还结果。
