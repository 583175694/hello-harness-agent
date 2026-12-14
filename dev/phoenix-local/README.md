# Arize Phoenix 本地研发轨迹排查

用于在本地/内网一键启动 Arize Phoenix，接收 `apps/api` 上报的 OpenTelemetry（OpenInference）链路数据。

## 启动服务

```bash
docker compose -f dev/phoenix-local/docker-compose.yml up -d
```

启动后访问 Web UI：`http://127.0.0.1:6006`（容器仅绑定本机回环地址 `127.0.0.1:6006`，禁止直接暴露公网）。

生产环境排查请使用 SSH 本地端口转发：

```bash
ssh -N -L 6006:127.0.0.1:6006 -p 22 ubuntu@175.178.23.83
```

然后在本地浏览器打开 `http://127.0.0.1:6006` 即可安全查看线上轨迹。

停止服务：

```bash
docker compose -f dev/phoenix-local/docker-compose.yml down
```

## 在 `apps/api` 中开启追踪

在仓库根目录 `.env` 中添加（或取消注释）：

```dotenv
OTEL_TRACING_ENABLED=true
OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:6006/v1/traces
OTEL_SERVICE_NAME=hello-harness-agent-api
OTEL_TRACE_PROJECT_NAME=hello-harness-agent
OTEL_TRACE_CAPTURE_CONTENT=true
OTEL_TRACE_MAX_ATTR_CHARS=16384
```

重启 `pnpm --filter @harness/api dev` 后，在 Web UI 的 `hello-harness-agent` Project 下即可查看 `agent.run`、`llm.round`、`tool.execute`、`context.compaction` 瀑布图与 Session 串联。
