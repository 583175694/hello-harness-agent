# C3-D：Session Sandbox 内 Chromium + `agent-browser`

> **定位**：在 C3 Session Sandbox 容器内预装 Chromium 与 `agent-browser` CLI，使模型能通过 `bash` 处理需要 JS 渲染、截图或页面交互的任务，并将截图 Collect 为图片 Artifact；**D0–D3 已落地**，独立 `browser_*` 薄封装 Tool（D4）暂未做，完整本机 Browser Use 归属后续 **C8**。

## 1. 架构与核心链路

```text
Host (Agent Runtime / BashTool)
  └─> bash-shell-env.ts 注入 AGENT_BROWSER_SESSION=harness-<sessionId>
        └─> OpenSandbox Session (镜像 Dockerfile.harness-sandbox-browser)
              ├─> bash: agent-browser open https://... && agent-browser snapshot
              └─> bash: agent-browser screenshot /workspace/out/page.png (output Collect → Artifact)
```

- **核心资产**：`dev/opensandbox-local/{Dockerfile.harness-sandbox-browser,build-browser-image.sh}`、`apps/api/src/sandbox/{sandbox-shell-env,bash-command-policy.service,sandbox-config}.ts`。

## 2. 关键契约与硬参数

| 项 | 现网契约 | 说明 |
| --- | --- | --- |
| **Session 隔离** | `AGENT_BROWSER_SESSION` = `harness-<sessionId>` | 同 Session 跨 Run 复用 `/workspace` 与浏览器状态，随 Sandbox 销毁清空 |
| **网络与审批** | `agent-browser` + URL 归类为 `network`，**免批自动执行** | `SANDBOX_EGRESS_HOST_ALLOWLIST_ENFORCED = false`（`sandbox-config.ts`） |
| **资源建议** | 启用浏览器镜像时建议分配 **3–4 GiB RAM** | 单条 `bash` 仍受 `600s` 超时与 `20 MiB` Collect 上限约束 |
| **模型可见内容** | 仅 `agent-browser` CLI 文本、`snapshot` YAML 与 Collect 后的图片 Artifact | 不在 Workbench 实时直播浏览器画面 |

## 3. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **D0–D3 落地**<br>2026-09 ~ 12 | 仅 `web_fetch` 静态抓取；原设计 `network` 需逐域名审批 | SPA 动态页面空白；高频浏览交互被逐次审批打断 | 专用 `harness-sandbox-browser` 镜像 + `AGENT_BROWSER_SESSION` 注入 + `network` 免批放行 | 容器内安全完成动态网页抓取与截图交付 |

## 4. 配置与测试入口

- **镜像构建**：`dev/opensandbox-local/build-browser-image.sh`。
- **单测**：`apps/api/test/unit/sandbox/bash-command-policy.spec.ts`、`apps/api/test/unit/tools/bash.tool.spec.ts`。
