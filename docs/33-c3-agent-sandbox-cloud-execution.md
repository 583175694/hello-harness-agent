# C3 Agent Sandbox & 沙箱浏览器（OpenSandbox + `agent-browser`）

> **定位**：为每个 Session 提供隔离的云端容器执行环境（`OpenSandbox` + Docker），支持 `bash`、`job_*` 后台任务与容器内 Chromium + `agent-browser` CLI（C3-D）；策略审批、凭证与 Artifact 归档留在可信 Host。默认关闭，需配置 `SANDBOX_*` 启用。

## 1. 架构与核心链路

```text
Agent Runtime (Host)
  ├─> BashTool (bash) / JobTools (job_output, job_list, job_kill)
  │     └─> BashCommandPolicyService (install 走 K3.2 审批; network 免批)
  │           └─> SandboxManagerService (Session 级租约 + 404 自动重建 runWithAutoRecreate)
  │                 ├─> OpenSandboxProvider (容器内注入 NO_COLOR / HARNESS_* / AGENT_BROWSER_SESSION)
  │                 │     └─> agent-browser CLI → Chromium (Dockerfile.harness-sandbox-browser)
  │                 └─> SandboxWorkspaceService (inputFiles Stage / output Collect → Artifact)
  └─> SandboxJobWatcherService (后台任务 wakeup) + SandboxOrphanScannerService
```

- **核心模块**：`apps/api/src/sandbox/{sandbox-manager.service,opensandbox.provider,sandbox-instance.repository,sandbox-job.service,sandbox-job-watcher.service,sandbox-orphan-scanner.service,sandbox-egress-audit.service,sandbox-shell-env,bash-command-policy.service,sandbox-workspace.service,sandbox-error,sandbox-config}.ts`、`apps/api/src/tools/{bash,job}.tools.ts`、`dev/opensandbox-local/{Dockerfile.harness-sandbox-browser,build-browser-image.sh}`。

## 2. 关键契约与硬参数

| 项 | 现网契约 / 默认值 | 说明 |
| --- | --- | --- |
| **主工具** | `bash`（`execute_command` 仅别名）+ `job_output/list/kill` | 每次调用为独立 `bash -c`，不保留 `cwd`/环境变量 |
| **实例生命周期** | **Session 级**（`sandbox_instances` + `releaseRunLease`） | 跨 Run 共享 `/workspace` 与已装依赖；`renew_intent` 自动续期 |
| **审批与 Egress** | 普通命令与 `network`（`curl`/`wget`/`agent-browser`）**免批**；`install` 与升权走 **K3.2 审批** | `SANDBOX_EGRESS_HOST_ALLOWLIST_ENFORCED = false`（按命令内 HTTPS 域名动态放行并审计） |
| **超时与配额** | `bash` 默认 `120s`、上限 `600s`；默认 `2GiB RAM / 256 PID`（browser 镜像建议 `3–4GiB`） | Collect 单文件上限 `20 MiB`；超长输出 spill 为 Artifact |
| **C3-D 浏览器** | `AGENT_BROWSER_SESSION=harness-<sessionId>` | 隔离 Session 浏览器状态；模型仅见 CLI 文本、`snapshot` YAML 与 Collect 截图 Artifact（D4 独立 `browser_*` 工具未做） |
| **安全拦截** | `bash.tool.ts` 禁止通过 `python-pptx` 生成 PPTX | 强制走 `ai-ppt-html` + `ppt_export` |

## 3. 关键工程取舍与边界坑点

1. **404 自动重建（`runWithAutoRecreate`）**：远端容器因 TTL 销毁后，捕获 `isSandboxNotFoundError`（404）自动清理旧记录并重建容器，避免长会话崩溃。
2. **非零退出不是 Tool 失败**：`bash` 返回正交字段 `{ exitCode, signal, timedOut, aborted, stdout, stderr, durationMs }`，脚本报错交由模型自愈。

## 4. 演进链路（来时路，简述）

| 阶段 | 之前做法 → 遇到问题 | 现网改法 → 效果 |
| --- | --- | --- |
| **C3-A → C3-C** | `execute_command` 每次审批 + Run 级销毁 → 打断频繁且重装依赖慢 | 改名 `bash` + Session 级实例 + `job_*` 后台唤醒，兼顾安全与开发效率 |
| **C3-D 与加固** | 无 JS 渲染能力；network 审批打断流畅；容器过期 404 直接报错 | 专用 `harness-sandbox-browser` 镜像 + `network` 免批 + `runWithAutoRecreate` + `renew_intent`（`2f22b96`） |

## 5. 配置与测试入口

- **本地服务**：`dev/opensandbox-local/`（`opensandbox-server@0.2.3` 监听 `127.0.0.1:28473`）。
- **单测**：`apps/api/test/unit/sandbox/*.spec.ts`、`apps/api/test/unit/tools/bash.tool.spec.ts`。
