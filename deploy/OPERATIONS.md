# Hello Harness Agent 运维手册

本文档面向 `hello-harness-agent` 的服务端日常启动、更新、检查和故障处理。

## 1. 当前部署信息

| 项目 | 配置 |
| --- | --- |
| 服务器 | `ubuntu@175.178.23.83` |
| 项目目录 | `/www/hello-harness-agent` |
| Web 入口（主） | `https://pipishrimp.cn/agent`（`/` 302 到 `/agent`） |
| Web 入口（备用） | `http://175.178.23.83:4317/agent` |
| Web/API 健康检查 | `https://pipishrimp.cn/readyz` 或 `http://175.178.23.83:4317/readyz` |
| 域名 Nginx | `/etc/nginx/sites-available/chat-app.conf`（仓库模板 `deploy/pipishrimp.cn.nginx.conf`） |
| 招聘页（独立） | `https://pipishrimp.cn/recruitment/index.html` |
| API 内部地址 | `127.0.0.1:4318` |
| OpenSandbox | `127.0.0.1:28473` |
| Phoenix 轨迹服务 | `127.0.0.1:6006`（仅本机回环，禁止公网开放） |
| 数据库 | PostgreSQL `hello_harness_agent` |
| API 服务 | `hello-harness-agent.service` |
| 沙箱服务 | `opensandbox.service` |
| Web 反向代理 | Nginx `/etc/nginx/conf.d/hello-harness-agent.conf` |

项目使用独立目录、独立 PostgreSQL 数据库和独立 systemd 服务。不要对服务器执行全局 Docker 清理、全局 PostgreSQL 重置或 Nginx 配置覆盖。

2026-12-31 发布记录见 [5.4](#54-project-workspace)。API 与数据库对应 `4accabf`，Web 最后更新至 `236c501`。保留公网 HTTP 入口的 UUID 兼容逻辑，否则该入口发送消息会失败。
运行时使用 `/home/ubuntu/.local/node-v22/bin/node`（22.22.2）、pnpm 10.11.0、OpenSandbox 0.2.3。服务器默认 Node 20 不用于本项目。

## 2. 登录与日常检查

```bash
ssh -p 22 ubuntu@175.178.23.83

sudo systemctl status hello-harness-agent opensandbox nginx --no-pager
curl -fsS http://127.0.0.1:4317/readyz
curl -fsS https://pipishrimp.cn/readyz
curl -fsS http://175.178.23.83:4317/readyz
ss -ltn | grep -E ':(4317|4318|28473)\b'
```

`readyz` 应返回 `status=ok`，并且 `database`、`artifactStore` 都为 `ok`。

### 2.1 鉴权与 Cookie

生产环境 `.env` 必须设置 `AUTH_MODE=required`，并配置 `WEB_ORIGIN` 与 Nginx 同源反代（域名 `443` 与备用 `4317` 均反代 `/api` 到 `4318`），以便浏览器携带 `HttpOnly` Cookie（`AUTH_COOKIE_NAME`，默认 `harness_session`）。域名入口当前 `WEB_ORIGIN=https://pipishrimp.cn`。

| 变量 | 说明 |
| --- | --- |
| `AUTH_MODE` | `required`（生产）或 `local`（仅开发/单用户） |
| `AUTH_SESSION_TTL_DAYS` | 登录 Session 有效期，默认 30 天 |
| `WEB_ORIGIN` | 必须与前端页面 Origin 一致，且 API 启用 CORS `credentials` |
| SMTP / 腾讯云 SMS | 生产发码；未配置时非 production 会在 API 日志打印验证码 |

HTTPS 入口需保证 Cookie `Secure` 生效（Nginx 需转发 `X-Forwarded-Proto: https`）。用户封禁后现有 Session 会被撤销，需重新登录。

### 2.2 账号模型与测试习惯

- 一个 Harness 账号可同时绑定邮箱与手机号，两种方式登录**同一用户数据**（`users.email` / `users.phone` 全局唯一）。
- 若用户先用邮箱、再用手机各登录一次，会创建**两个账号**；在设置里绑定冲突时会返回 `IDENTITY_ALREADY_BOUND`，前端会引导用户改用已注册的方式登录并在原账号内绑定。**当前不提供账号合并**，勿在工单中承诺「后台帮合并」除非已排期开发。
- 内部验收与 dogfood：**不要**用同一邮箱/手机各登一次当 A/B 隔离测试号；应「账号 A 登录 → 设置绑定另一种方式」，或使用两个不同的邮箱/手机号。
- 管理员 bootstrap（`AUTH_BOOTSTRAP_ADMIN_EMAIL` / `AUTH_BOOTSTRAP_ADMIN_PHONE`）仅对**首次**以该标识登录创建的账号生效；请固定一种管理员登录方式，避免误用另一种标识注册成普通新用户。

公网访问还需要同时满足：

1. 腾讯云安全组入站允许来源 `0.0.0.0/0`、协议 `TCP`、端口 `4317`。
2. 服务器 UFW 允许 `4317/tcp`：

```bash
sudo ufw status
sudo ufw allow 4317/tcp comment 'Hello Harness Agent'
```

## 3. 启动、停止和重启

```bash
# 启动
sudo systemctl start opensandbox hello-harness-agent
sudo systemctl reload nginx

# 重启 API（代码或 .env 变更后）
sudo systemctl restart hello-harness-agent

# 重启 OpenSandbox（只在沙箱服务异常时）
sudo systemctl restart opensandbox
sudo systemctl start hello-harness-agent

# 停止项目 API
sudo systemctl stop hello-harness-agent
```

服务已经设置开机自启。确认：

API 的 systemd 单元依赖 OpenSandbox；停止或重启 OpenSandbox 可能连带停止 API，之后必须检查并启动 API。重启前确认没有重要的运行中任务；不保证任务跨进程重启后自动续跑。

```bash
sudo systemctl is-enabled hello-harness-agent opensandbox nginx
```

不要通过 `npm start`、`pnpm dev` 另起一份生产 API，否则会造成端口冲突或运行多个 Worker。

## 4. 查看日志

```bash
sudo journalctl -u hello-harness-agent -n 100 --no-pager
sudo journalctl -u hello-harness-agent -f

sudo journalctl -u opensandbox -n 100 --no-pager
sudo journalctl -u opensandbox -f

sudo tail -n 100 /var/log/nginx/error.log
sudo tail -n 100 /var/log/nginx/access.log
```

API 日志中的 `API 服务已启动` 表示进程已监听；`readyz` 失败时先看数据库和 Artifact Store 检查结果，再看 API 日志中的具体错误。

## 5. 发布新版本

### 5.0 GitHub Actions 自动部署（默认方式）

常规发布直接推送或合并 PR 到 `main` 分支即可触发 [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml)（名称 `Deploy to Production`），也可在 GitHub Actions 页面通过 `workflow_dispatch` 手动重跑。推送其他分支不会触发部署。当前工作流未按文档路径排除推送。仅改文档且无需发布时，在推送至 `main` 的提交信息中加入 `[skip ci]`，不要再手动触发工作流。

- **并发控制**：同一时间只运行一个部署任务（`concurrency: deploy-production`，`cancel-in-progress: false`），后续合并会自动排队。
- **执行步骤（不执行备份）**：
  1. 通过 `rsync -az --delete` 上传代码到 `/www/hello-harness-agent/`，自动排除 `.git/`、`.github/`、`node_modules/`、`.env`、`/artifacts/`、`dist/`、`.DS_Store`、`/.cache/`、`/dev/opensandbox-local/`，并保持根目录权限为 `755`。
  2. 远程使用 `/home/ubuntu/.local/node-v22/bin` 执行 `corepack pnpm install --frozen-lockfile` → `db:generate` → `db:deploy` → `corepack pnpm build` → `sudo systemctl restart hello-harness-agent`。
  3. 轮询 `http://127.0.0.1:4317/readyz`（最长 30 秒），校验 `https://pipishrimp.cn/agent` 与 `http://127.0.0.1:4317/agent` 返回 `200`，并确认 `hello-harness-agent`、`opensandbox`、`nginx` 均为 `active`；失败时自动输出最近 40 行 API 日志。
- **GitHub 仓库配置**：
  - 必填 Secret：`DEPLOY_SSH_KEY`（对应 `ubuntu@175.178.23.83:~/.ssh/authorized_keys` 中的专用无密码部署私钥）。
  - 可选 Variables：`DEPLOY_HOST`（默认 `175.178.23.83`）、`DEPLOY_USER`（默认 `ubuntu`）、`DEPLOY_PORT`（默认 `22`）。
- **何时仍走下方手动流程**：修改 `.env`、更新 Nginx 配置、重建 OpenSandbox 镜像，或涉及高风险/不兼容数据库迁移需要提前做备份时，按第 5.1～5.3 节手动执行。

以下第 5.1～5.2 节是有短暂停机和部署前备份的手动维护窗口发布流程。在上传覆盖代码之前先执行第 5.2 节的备份命令；确认无重要运行中的任务后停止 API，再上传、安装、迁移和构建。构建失败时保持维护状态并排查，不启动未验证的产物。涉及不兼容 schema 的迁移需单独评估回滚方式。

### 5.1 本地上传

在本地仓库根目录执行。`--exclude='/artifacts/'` 的斜杠很重要，避免误排除 `apps/api/src/artifacts` 源码目录。

```bash
rsync -az --delete \
  --exclude='.git/' \
  --exclude='node_modules/' \
  --exclude='.env' \
  --exclude='/artifacts/' \
  --exclude='dist/' \
  --exclude='.DS_Store' \
  --exclude='/.cache/' \
  --exclude='/dev/opensandbox-local/' \
  -e 'ssh -p 22' \
  ./ ubuntu@175.178.23.83:/www/hello-harness-agent/
```

`--delete` 只允许用于确认过目标目录就是 `/www/hello-harness-agent` 的场景；不要把目标写成 `/www` 或服务器根目录。
这里保留服务器专用的 OpenSandbox Dockerfile（含镜像源适配）；需要更新沙箱时单独合并和发布。该命令上传当前工作区，上传前用 `git status` 和 `git log -1` 确认版本。

`.cache/` 必须排除：systemd 单元的 `ReadWritePaths` 包含 `/www/hello-harness-agent/.cache`，目录一旦被 `--delete` 删除，服务会以 `status=226/NAMESPACE`（`Failed to set up mount namespacing`）无限重启。如果已经删掉，补建即可：

```bash
sudo mkdir -p /www/hello-harness-agent/.cache
sudo chown ubuntu:ubuntu /www/hello-harness-agent/.cache
sudo systemctl restart hello-harness-agent
```

上传前建议用干净版本导出，避免把本地未提交的草稿一起发到生产：

```bash
export_dir=$(mktemp -d /tmp/deploy-<commit>.XXXXXX)
chmod 755 "$export_dir"
git archive <commit> | tar -x -C "$export_dir"
rsync ... "$export_dir"/ ubuntu@175.178.23.83:/www/hello-harness-agent/
```

**`mktemp -d` 建出的目录默认是 `700`，`rsync -a` 会把这个权限覆盖到 `/www/hello-harness-agent` 本身。** 根目录一旦不是可穿越的（`x`）权限，Nginx 以 `www-data` 读静态文件就会失败，表现为整站 500：

```text
stat() ".../apps/web/dist/index.html" failed (13: Permission denied)
rewrite or internal redirection cycle while internally redirecting to "/index.html"
```

上传后先核对并修正，再 reload：

```bash
chmod 755 /www/hello-harness-agent
ls -ld /www/hello-harness-agent        # 应为 drwxr-xr-x
curl -s -o /dev/null -w '%{http_code}\n' https://pipishrimp.cn/agent
```

### 5.2 服务端构建和迁移

```bash
cd /www/hello-harness-agent
export PATH=/home/ubuntu/.local/node-v22/bin:$PATH

corepack pnpm install --frozen-lockfile
corepack pnpm --filter @harness/api db:generate
```

以下备份应在第 5.1 节上传之前执行。先停 API 保持数据库与本地文件快照一致；数据库、代码、配置和文件均需备份：

```bash
mkdir -p /www/hello-harness-agent-backups
chmod 700 /www/hello-harness-agent-backups
umask 077
sudo systemctl stop hello-harness-agent
backup_stamp=$(date +%Y%m%d-%H%M%S)
sudo -u postgres pg_dump -Fc hello_harness_agent \
  > "/www/hello-harness-agent-backups/pre-$backup_stamp.dump"
tar --exclude=node_modules -czf "/www/hello-harness-agent-backups/pre-$backup_stamp.tar.gz" \
  -C /www/hello-harness-agent .
sudo -u postgres pg_restore --list < "/www/hello-harness-agent-backups/pre-$backup_stamp.dump" > /dev/null
```

然后执行：

```bash
corepack pnpm --filter @harness/api db:deploy
corepack pnpm build
sudo systemctl restart hello-harness-agent
curl -fsS http://127.0.0.1:4317/readyz
```

如果迁移失败，不要继续重启服务；保留终端错误和 API 日志，先确认失败的 migration 是否已部分执行。
备份压缩包包含密钥，须限制访问并定期复制到受控的异地存储。COS 对象和 OpenSandbox 工作区不在此压缩包内；重要 COS 对象应使用独立的版本保留/备份策略。长期业务数据应通过 Artifact/COS 保存，不能依赖临时沙箱。

### 5.3 Nginx 配置变更

```bash
sudo nginx -t
sudo systemctl reload nginx
```

`nginx -t` 失败时不要 reload。

| 配置 | 用途 |
| --- | --- |
| `/etc/nginx/conf.d/hello-harness-agent.conf` | 公网 IP `:4317` 备用入口 |
| `/etc/nginx/sites-available/chat-app.conf` | `pipishrimp.cn` HTTPS（Let's Encrypt）+ `/recruitment` |

更新域名站点时，先备份再覆盖并 reload：

```bash
sudo cp /etc/nginx/sites-available/chat-app.conf \
  /etc/nginx/sites-available/chat-app.conf.bak-$(date +%Y%m%d-%H%M%S)
sudo cp /www/hello-harness-agent/deploy/pipishrimp.cn.nginx.conf \
  /etc/nginx/sites-available/chat-app.conf
sudo nginx -t && sudo systemctl reload nginx
```

证书续期由 certbot 管理；续期后一般无需改 Nginx 路径（仍指向 `/etc/letsencrypt/live/pipishrimp.cn/`）。

### 5.4 Project Workspace

**2026-12-31 首发**。合并 `4accabf` 时用 `[skip ci]` 跳过自动部署，按维护窗口手动发布。先独立预构建，再将初始数据库快照恢复到临时库 `hha_rehearsal_1231`，在副本上跑通全部迁移，验证项目创建、归档、删除和事务回滚。演练库与初始快照已清理。

**数据库与运行配置**

- 生产保留 PostgreSQL 14.23。预编译包与现有依赖冲突，改用经 PostgreSQL 仓库签名索引和 SHA-256 校验的 pgvector 0.8.7 源码编译。迁机或恢复到新实例时，先为目标 PostgreSQL 主版本安装匹配的扩展文件，再由管理员在目标库启用 `CREATE EXTENSION IF NOT EXISTS vector;`。数据库备份不包含服务器上的扩展二进制。
- 核对 `MEMORY_EMBEDDING_DIMENSIONS=2560` 与 `project_message_embeddings.embedding` 的 `vector(2560)` 一致。沿用现有向量网关。服务端启用 `HISTORY_RETRIEVAL_ENABLED`、`ATTACHMENT_RETRIEVAL_ENABLED`、`MEMORY_READ_ENABLED`、`MEMORY_WRITE_ENABLED`，实际读取范围仍受用户设置和项目策略限制。
- `SANDBOX_PROJECT_MOUNT_ROOT=/var/lib/opensandbox/harness-projects` 由 API 服务用户管理，位于 OpenSandbox 的 `storage.allowed_host_paths` 允许目录内。systemd 通过 `/etc/systemd/system/hello-harness-agent.service.d/project.conf` 的 `ReadWritePaths` 允许 API 写入该目录。容器内 `/workspace/project` 挂载为只读，已用临时沙箱核验挂载标志和读取能力。迁机时单独核对该配置和沙箱配置。

**正式停写备份**。确认没有活跃 Run 后停止 API，在服务器 `/www/hello-harness-agent-backups/workspace-1231/` 保存以下文件。目录权限为 `0700`，备份文件为 `0600`。本次只保留本机副本，未做异地备份。

| 文件 | 内容及验证 |
| --- | --- |
| `pre.dump` | 约 246 MiB，迁移前 PostgreSQL 自定义格式逻辑备份。用 `pg_restore --exit-on-error -f /dev/null` 完整读取。实际恢复演练使用的是此前的初始快照 |
| `pre.tar.gz` | 约 189 MiB，旧代码、生产 `.env` 和本地 `artifacts/`，排除 `node_modules`。核对过归档清单，包含密钥，不得提交或公开 |
| `SHA256SUMS` | 两个备份文件的校验值，发布后复核通过 |
| `check.sql`、`before.count`、`after.count`、`deploy.log` | 原业务表字段清单与校验查询、停写期间迁移前后结果、发布日志 |

**增量迁移**。正式备份校验后启用扩展，生成 Prisma Client，执行 `corepack pnpm --filter @harness/api db:deploy`。以下六项按顺序成功应用，累计 41 项。已上线环境无需重放 SQL。

| [迁移目录](../apps/api/prisma/migrations/) | 主要变更 |
| --- | --- |
| `20261228190000_project_workspace` | 项目表、会话与文件归属、清理任务唯一索引及 Run 快照 |
| `20261229120000_project_lifecycle` | 会话移动、写保护、沙箱挂载、删除清单与异步清理 |
| `20261229180000_project_memory` | 记忆范围、策略版本、历史快照和检索设置 |
| `20261229190000_retrieval_defaults` | 调整检索默认值，保留已保存的偏好 |
| `20261229210000_project_message_embeddings` | 新增项目消息向量缓存 |
| `20261230100000_project_pgvector` | 绑定项目、清理无效缓存，向量列转为 `vector(2560)` |

停写期间按原字段计算各表行数和排序后的行内容摘要。26 张原业务表逐表一致，包括 25 个用户、501 个会话、5,558 条消息、64,926 个文件和 1,215 个产物。核对后启动 API，公网 `/agent` 返回 200，`/readyz` 的数据库和文件存储均为 `ok`。

**两次 Web 补丁**。`885591e` 增加「没有项目」空态，`236c501` 修复删除展开项目后的多余请求。两次均跳过自动部署，先备份前端，构建并同步静态资源，最后切换入口并比对公网 JS。未重启 API 或执行迁移。两次发布前的 Web 产物分别在 `/www/hello-harness-agent-backups/web-885591e/previous/` 和 `/www/hello-harness-agent-backups/web-236c501/previous/`。回退前端时先核对版本与 API 兼容性，先恢复对应静态资源，再切换入口。不要用首发数据库备份回退 Web 补丁。

可在服务器上只读复核首发备份及迁移时的校验结果。

```bash
cd /www/hello-harness-agent-backups/workspace-1231
sha256sum -c SHA256SUMS
cmp before.count after.count
```

如需恢复，按[第 10 节](#10-回滚)先在隔离库验证，单独评估备份之后的新增数据。该归档不覆盖 COS、OpenSandbox 工作区和项目目录外的系统配置。

## 6. 环境变量和密钥

生产配置文件：`/www/hello-harness-agent/.env`，权限必须为 `600`：

```bash
chmod 600 /www/hello-harness-agent/.env
```

`.env` 至少包含：

- `NODE_ENV=production`
- `API_HOST=127.0.0.1`、`API_PORT=4318`
- `WEB_ORIGIN=https://pipishrimp.cn`（若仅走 IP 备用入口则为 `http://175.178.23.83:4317`）
- `DATABASE_URL`
- 模型 API Key 和搜索服务配置
- COS 四项生产存储配置
- `SANDBOX_ENABLED=true`
- `SANDBOX_DOMAIN=127.0.0.1:28473`
- `SANDBOX_API_KEY`
- 带 digest 的 `SANDBOX_IMAGE`
- `HARNESS_SECRETS_MASTER_KEY`：MCP 凭据加密主密钥；必须保留并随数据库一起备份，不要随意重新生成，否则已有密文可能无法解密。
- OpenTelemetry / Phoenix 追踪（研发排查，按需开启）：
  - `OTEL_TRACING_ENABLED=true`（关闭设 `false`）
  - `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:6006/v1/traces`
  - `OTEL_SERVICE_NAME=hello-harness-agent-api`
  - `OTEL_TRACE_PROJECT_NAME=hello-harness-agent`
  - `OTEL_TRACE_CAPTURE_CONTENT=true`（若生产不记录正文，可改为 `false` 仅留耗时与 Token）
  - `OTEL_TRACE_MAX_ATTR_CHARS=16384`

修改 `.env` 后必须重启 API：

```bash
sudo systemctl restart hello-harness-agent
curl -fsS http://127.0.0.1:4317/readyz
```

不要把 `.env`、数据库 dump、OpenSandbox API Key 或模型 API Key 提交到 Git，也不要在聊天、工单或日志中打印完整密钥。

## 7. OpenSandbox 维护

OpenSandbox 的 Python 环境位于 `/home/ubuntu/opensandbox/.venv`，配置位于 `/home/ubuntu/opensandbox/sandbox.toml`。

```bash
sudo systemctl status opensandbox --no-pager
sudo journalctl -u opensandbox -n 100 --no-pager
curl -i http://127.0.0.1:28473/
```

未带 API Key 时返回 `401` 属于正常鉴权行为。不要直接删除 OpenSandbox 数据目录；其中的 SQLite 文件记录沙箱状态。

浏览器沙箱镜像更新：

以下 `APT_MIRROR` 参数依赖服务器 Dockerfile 中的对应实现；不要用未包含该实现的本地文件直接覆盖。Docker Hub 拉取失败时优先使用已核验的镜像缓存/镜像源，不要修改全局 Docker 配置或重启其他项目。

```bash
cd /www/hello-harness-agent
sudo docker build --network=host \
  --build-arg APT_MIRROR=mirrors.cloud.tencent.com \
  -f dev/opensandbox-local/Dockerfile.harness-sandbox-browser \
  -t harness-sandbox-browser:local dev/opensandbox-local
sudo docker image inspect harness-sandbox-browser:local --format '{{json .RepoDigests}}'
```

把实际 digest 写入 `.env` 的 `SANDBOX_IMAGE` 后重启 API。不要执行 `docker system prune`，那会影响服务器其他项目。

## 8. 发布后冒烟验证

服务端项目自带两个脚本：

```bash
cd /www/hello-harness-agent

# 创建临时沙箱，执行 Python 和 agent-browser，然后清理沙箱
/home/ubuntu/.local/node-v22/bin/node --env-file=.env deploy/smoke-sandbox.cjs

# 创建会话，调用真实模型并等待 completed
/home/ubuntu/.local/node-v22/bin/node deploy/smoke-chat.cjs
```

浏览器端验证建议使用公网 URL：

1. 打开 `https://pipishrimp.cn/agent`（或备用 `http://175.178.23.83:4317/agent`）。
2. 新建会话，发送“请只回复 DEPLOY_BROWSER_OK”。
3. 确认收到完整回复，刷新页面后消息仍在。
4. 打开浏览器控制台，确认没有 `crypto.randomUUID`、SSE 或 5xx 错误。

### 8.1 Project Workspace

[2026-12-31 生产验收记录](../docs/59-project-workspace.md#85-生产验收)列出覆盖范围、结果及每轮数据基线。复测时使用独立浏览器上下文和临时普通账号，只操作当次创建的项目、会话和资料。

1. 记录原有业务行的 ID 和内容摘要。验证无项目时显示「没有项目」，创建项目后提示消失。用合成内容检查同项目跨会话引用、普通会话隔离和第二个账号的访问控制。
2. 上传小文件并粘贴文本，确认解析完成、模型能引用、沙箱只读加载正常。检查会话移动、归档恢复和产物保存。
3. 展开两个各含会话的测试项目。先从侧栏删除一个，再从项目主页删除另一个。确认删除受理后不再请求该项目的 `GET /api/agent/projects/:id/sessions`，没有 `Not Found` 提示，剩余项目仍可用，最后刷新显示空态。跨账号访问返回的 404 属于预期拒绝。
4. 用删除响应的 `deletionId` 查询 `GET /api/agent/project-deletions/:id`，确认 `completed` 后再清理临时账号。若失败，检查任务的 `lastError` 和 API 日志，保留清理清单。核对原有 ID 均存在且内容一致，另行核实期间新增或变更的记录，勿按总行数差值清理。保留真实用量和审计记录。

## 9. 常见故障

### 页面打不开或连接超时

```bash
sudo systemctl is-active nginx hello-harness-agent
ss -ltn | grep ':4317'
sudo ufw status
curl -fsS http://127.0.0.1:4317/readyz
```

服务器本机正常、外部超时：检查腾讯云安全组是否已关联到 `175.178.23.83` 实例，来源是否为 `0.0.0.0/0`，以及是否存在更高优先级拒绝规则。

### 页面能开但发送时报错

```bash
sudo journalctl -u hello-harness-agent -n 150 --no-pager
curl -fsS http://127.0.0.1:4317/readyz
```

浏览器控制台和 Network 面板重点检查 `/api/agent/sessions`、`/api/agent/sessions/<id>/runs` 和 `/events`。公网 HTTP 环境下不要假设 `crypto.randomUUID()` 一定存在；前端应使用项目的 `createClientId()`。

### `readyz` 显示数据库失败

```bash
sudo systemctl status postgresql --no-pager
sudo -u postgres psql -d hello_harness_agent -c 'select 1;'
```

确认 `.env` 中 `DATABASE_URL` 与服务器实际数据库角色一致；不要修改其他项目的数据库。

### 沙箱工具失败

```bash
sudo systemctl status opensandbox docker --no-pager
sudo journalctl -u opensandbox -n 150 --no-pager
sudo docker images | grep -E 'harness-sandbox|opensandbox/(execd|egress)'
```

确认 `SANDBOX_DOMAIN`、`SANDBOX_API_KEY`、`SANDBOX_IMAGE` 一致，且镜像 tag/digest 在本机存在。

### API 反复重启

```bash
sudo systemctl status hello-harness-agent --no-pager -l
sudo journalctl -u hello-harness-agent -b --no-pager
```

常见原因是生产环境缺少 COS 配置、数据库连接失败、端口 4318 被占用或 `.env` 格式错误。

## 10. 回滚

先确定旧代码是否兼容当前数据库 schema。兼容时可进行代码回滚；不兼容时先制定数据恢复方案，不能只启动旧代码。

```bash
sudo systemctl stop hello-harness-agent
# 此时备份当前代码、数据库和 artifacts，保留故障现场。
# 按第 5 节上传已验证版本，保留当前 .env 和 /artifacts/。
# 安装该版本依赖、生成 Prisma Client、完成构建后再启动。
```

数据库回滚只能在明确知道 migration 影响、并确认备份文件正确时进行；优先恢复代码并向前修复 migration，不要未经确认直接 `drop database`。
恢复备份会丢失备份之后的新数据，必须明确恢复时间点和影响范围。建议先把 dump 恢复到独立测试数据库验证，不在共享 PostgreSQL 上执行全局恢复。

## 11. 资源与存储维护

```bash
df -h /
free -h
du -sh /www/hello-harness-agent/artifacts /www/hello-harness-agent-backups
sudo docker system df
sudo docker ps --format 'table {{.ID}}\t{{.Names}}\t{{.Image}}\t{{.Status}}'
```

上述 Docker 命令只做检查。清理时先确认具体容器/镜像属于本项目且没有使用者；不要批量删除所有停止容器或悬空镜像。数据库中存在的附件不能直接从 artifacts/COS 删除。备份保留至少一个已验证恢复点，删除前确认异地副本可用。
PDF 渲染与 **HTML→PPTX**（`dom-to-pptx` / Workbench「下载 PPTX」）需要宿主机上真实可执行的 Chrome/Chromium。两套浏览器分工不同：

- **Playwright** 负责预检与溢出度量，可用镜像自带的 Chromium，也可用 `~/.cache/ms-playwright`。
- **Puppeteer（`dom-to-pptx`）** 负责出 PPTX，优先复用系统 Chrome。不要把它指向 Playwright 的 `ms-playwright` 目录。

**推荐：装 Google 官方 Chrome（Debian/Ubuntu）**

Ubuntu 22.04 的 `apt-get install chromium-browser` 是**空壳转接包**：它的 `preinst` 会去连 snap store，连不上时每分钟重试、最长 30 分钟，期间一直占着 dpkg 锁。**不要用这个包**。改从 Google 下载官方 deb：

```bash
curl -fsSL -o /tmp/google-chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
sudo DEBIAN_FRONTEND=noninteractive dpkg -i /tmp/google-chrome.deb || true
sudo DEBIAN_FRONTEND=noninteractive apt-get -f install -y
google-chrome-stable --version
```

然后在 API 的 `.env` 写绝对路径并重启：

```bash
HARNESS_CHROMIUM_PATH=/usr/bin/google-chrome-stable
sudo systemctl restart hello-harness-agent
```

**若 dpkg 已被空壳包卡住**（表现为 `apt` 一直不返回、`ps` 里有 `snap info chromium`）：

```bash
# 1. 终止 snap 探测与 apt/dpkg 进程
sudo pkill -f "snap info chromium"
sudo pkill -f "apt-get .*chromium-browser"
sudo pkill -f "dpkg --status-fd"
# 2. 该包的 preinst 脚本就是卡点，禁用后强制清除
sudo mv /var/lib/dpkg/info/chromium-browser.preinst \
        /var/lib/dpkg/info/chromium-browser.preinst.disabled 2>/dev/null || true
sudo dpkg --purge --force-all --force-remove-reinstreq chromium-browser
sudo dpkg --audit   # 应无输出或只剩可 configure 的包
```

**Puppeteer 缓存回退（可选）**

只有系统里找不到任何可执行 Chrome 时，Puppeteer 才会尝试自己下载约 200 MB 的 Headless Chrome。API 单元启用了 `ProtectHome=read-only`，进程写不了 `~/.cache/puppeteer`，会报 `mkdir '/home/ubuntu/.cache/puppeteer'`。此时：

- 优先修成上面的系统 Chrome；或
- 设 `PUPPETEER_CACHE_DIR=/www/hello-harness-agent/.cache/puppeteer`（单元已放行该目录），在维护窗口用 `ubuntu` 用户预装一次。

**验证导出是否可用**（不需要打开网页）：

```bash
cd /www/hello-harness-agent
/home/ubuntu/.local/node-v22/bin/node --env-file=.env --input-type=module -e '
import { writeFile } from "node:fs/promises";
import { exportDeckToPptxBuffer } from "./packages/ai-ppt/dist/export/export-pptx.js";
const p = "/tmp/deck-smoke.html";
await writeFile(p, "<html><body><section class=\"slide\" style=\"width:1280px;height:720px;overflow:hidden;font-family:\\\"Noto Sans CJK SC\\\",sans-serif\"><h1>冒烟</h1></section></body></html>");
const buf = await exportDeckToPptxBuffer(p);
console.log("pptx bytes", buf.length);
'
```

出现 `Using system browser: Google Chrome → /usr/bin/google-chrome` 且输出非零字节即成功。

当前入口是公网 HTTP，且应用使用本地用户模型；不要把该部署当作具备多用户身份隔离的生产系统。需要限制访问时，在本项目入口配置身份验证或收窄安全组来源；使用域名和 HTTPS 后同步调整 `WEB_ORIGIN`。

## 12. Arize Phoenix 研发轨迹服务与 SSH 端口转发

用于研发内部查看线上 `agent.run` / `llm.round` / `tool.execute` 瀑布图、TTFT 与缓存命中率。**Phoenix 仅绑定 `127.0.0.1:6006`，严禁在腾讯云安全组或 UFW 开放 `6006` 公网端口。**

### 12.1 服务端启动、更新与检查

```bash
cd /www/hello-harness-agent
docker compose -f dev/phoenix-local/docker-compose.yml up -d

# 确认仅监听 127.0.0.1:6006（不能是 0.0.0.0:6006）
ss -ltn | grep 6006
curl -fsS http://127.0.0.1:6006/v1/projects
```

停止或查看容器日志：

```bash
docker compose -f /www/hello-harness-agent/dev/phoenix-local/docker-compose.yml down
docker logs harness-phoenix-local --tail 50
```

### 12.2 本地通过 SSH 端口转发安全访问

需要排查线上轨迹时，在自己电脑终端执行（保持终端运行即可）：

```bash
ssh -N -L 6006:127.0.0.1:6006 -p 22 ubuntu@175.178.23.83
```

然后在本地浏览器访问 `http://127.0.0.1:6006`，进入 `Projects -> hello-harness-agent` 即可查看线上 Trace 与 Session。全部流量走 SSH 加密隧道，公网零暴露面。

> 磁盘维护：建议在 Phoenix Web UI 的 `Projects -> hello-harness-agent -> Config` 中配置 Trace 保留天数（如 7~14 天自动清理），避免长期运行后 SQLite 体积持续增长。

## 13. 相关文件

- 自动部署：`.github/workflows/deploy.yml`
- systemd：`deploy/hello-harness-agent.service`、`deploy/opensandbox.service`
- Nginx：`deploy/hello-harness-agent.nginx.conf`、`deploy/pipishrimp.cn.nginx.conf`
- Phoenix 轨迹：`dev/phoenix-local/docker-compose.yml`、`docs/50-otel-phoenix-trajectory.md`
- 沙箱验证：`deploy/smoke-sandbox.cjs`
- 对话验证：`deploy/smoke-chat.cjs`
- 环境模板：`.env.example`
