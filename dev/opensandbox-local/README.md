# 本地 OpenSandbox + Docker

Harness **C3-A** 本地调试：在本机用 Docker 作为 runtime，运行 OpenSandbox Server；Harness API 通过 `127.0.0.1:28473` 创建 Sandbox 并执行 `execute_command`。

权威进度与验收记录见 [`docs/33-c3-agent-sandbox-cloud-execution.md`](../../docs/33-c3-agent-sandbox-cloud-execution.md) §1.4–1.5。

## 前置

- **Docker Desktop**（或 Docker Engine）已启动。
- **`uv` / `uvx`** 可用（安装 `opensandbox-server@0.2.3`）。
- 建议预拉镜像（与 `sandbox.toml` 一致）：
  - `python:3.12-slim`（Harness 默认 `SANDBOX_IMAGE` digest 见下文）
  - **C3-D browser 变体**：本地构建 `harness-sandbox-browser:local`（见 [Browser 镜像](#browser-镜像-c3-d)）
  - `opensandbox/execd:v1.0.22`
  - `opensandbox/egress:v1.1.7`

## 启动 OpenSandbox Server

在仓库根目录：

```bash
./dev/opensandbox-local/start.sh
```

或：

```bash
cd dev/opensandbox-local
uvx opensandbox-server@0.2.3 --config sandbox.toml
```

- 监听：`http://127.0.0.1:28473`
- 配置：`sandbox.toml`（端口、`api_key`、Docker/execd/egress、SQLite 库 `./opensandbox.db`）
- 健康检查：`curl http://127.0.0.1:28473/health`

Server 需单独占一个终端；停止时在该终端 Ctrl+C。

## Harness 配置（仓库根 `.env`）

```env
SANDBOX_ENABLED=true
SANDBOX_DOMAIN=127.0.0.1:28473
SANDBOX_API_KEY=<与 sandbox.toml [server].api_key 相同>
SANDBOX_IMAGE=python:3.12-slim@sha256:2f17fc044b579bab302c2e8054d3a686e2cb9a83de48e70534b94cd8ebbe06a9
```

**Browser 镜像（C3-D）** 将 `SANDBOX_IMAGE` 换为本地 tag + 镜像 ID digest（本地回环地址使用固定的 Docker 镜像 ID 创建容器，远程仓库引用保持不变）：

```env
SANDBOX_IMAGE=harness-sandbox-browser:local@sha256:<镜像 ID 的 64 位十六进制值>
```

Chromium 建议 Docker Desktop **内存 3–4GiB**（默认 2GiB 易 OOM）。

修改后**重启** `pnpm dev`。未配齐时 `bash` 不会出现在模型工具列表中。

### Browser 镜像 (C3-D)

构建（仓库根或本目录）：

```bash
./dev/opensandbox-local/build-browser-image.sh
```

容器内手工 POC（经 OpenSandbox Session 或 `docker run --rm -it harness-sandbox-browser:local bash`）：

```bash
agent-browser --version
agent-browser open https://example.com
agent-browser screenshot /workspace/poc.png
```

写入 `.env` 的 digest：构建后执行

```bash
docker image inspect harness-sandbox-browser:local --format '{{.Id}}'
```

将 `sha256:…` 填入 `SANDBOX_IMAGE=harness-sandbox-browser:local@sha256:…`（Harness 要求镜像字符串含 `@`）。

## 项目资料只读挂载

项目资料需要 API、OpenSandbox 和 Docker 能访问同一宿主机目录。准备一个专用空目录，使用 `pwd -P` 确认真实绝对路径。将该路径加入 OpenSandbox 配置的 `[storage].allowed_host_paths`，并在 API 中设置同一路径的 `SANDBOX_PROJECT_MOUNT_ROOT`。只授权专用目录，避免把用户目录或整个临时目录加入白名单。重启相应服务后新建会话，既有沙箱不会补挂载。

项目测试使用已迁移的独立测试数据库和本地认证。配置好上面的挂载目录以及服务地址、密钥和镜像后运行以下命令。设置 `TEST_PROJECT_SANDBOX=true` 后，测试会校验真实 OpenSandbox 会话和容器内的写入失败，误用模拟沙箱将导致测试失败。

```bash
TEST_PROJECT_SANDBOX=true pnpm --dir apps/api exec vitest run test/integration/projects.integration.spec.ts -t 'blocks active runs|loads selected same-name'
```

## 验收

```bash
pnpm --filter @harness/api test
```

单测（fake Provider）覆盖 bash / egress / job 等协议；真实 OpenSandbox 用下文 **UI 冒烟** 或容器内 `agent-browser` 手工 POC。bash **network 免批**；收紧 egress 时改 `sandbox-config.ts` 中 `SANDBOX_EGRESS_HOST_ALLOWLIST_ENFORCED`（默认 false，命令内域名动态放行）。

## UI 冒烟（需审批）

在对话中让模型调用 `bash`，例如：

- `echo sandbox-ok`
- `exit 42`（验证 Tool 成功且 exitCode=42）
- 同 Run 内写文件再 `cat`（验证工作区保留）
- 上传文件 + `inputFiles` Stage + `output` Collect（须在同一消息带附件并约束必须用 Stage）

## 腾讯云（可选，非本机必需）

| 场景 | `SANDBOX_DOMAIN` |
| --- | --- |
| 本机（默认） | `127.0.0.1:28473` |
| Harness 与 OpenSandbox 同 VPC | `10.1.24.2:28473` |
| 公网（安全组放行，HTTP + Key 风险） | `175.178.23.83:28473` |

Harness 与 Server 不在同一台机器时不要填 `127.0.0.1`。
