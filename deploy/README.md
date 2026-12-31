# 服务端部署与运维

完整说明见 [运维手册 OPERATIONS.md](./OPERATIONS.md)，包含启动、发布、备份、回滚、配置和故障排查。

主入口为 [生产 Web](https://pipishrimp.cn/agent)，备用入口为 `http://175.178.23.83:4317/agent`。
服务器：`ubuntu@175.178.23.83`，项目目录：`/www/hello-harness-agent`。

```bash
ssh -p 22 ubuntu@175.178.23.83
sudo systemctl status hello-harness-agent opensandbox --no-pager
curl -fsS http://127.0.0.1:4317/readyz
sudo journalctl -u hello-harness-agent -n 100 --no-pager
```

常规发布直接推送或合并到 `main` 分支即可触发 [`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml) 自动部署到服务器（不执行备份）。涉及 `.env`、Nginx 配置修改或高风险变更需要提前备份时，先阅读运维手册的备份和维护窗口流程，保留生产 `.env`、artifacts 与服务器沙箱配置。不要执行全局 Docker 清理或修改其他项目。

2026-12-31 Project Workspace 的[迁移、备份与回退](./OPERATIONS.md#54-project-workspace)和[线上复测步骤](./OPERATIONS.md#81-project-workspace)见运维手册。仅更新文档时，在推送到 `main` 的提交信息中加入 `[skip ci]` 跳过自动部署。
