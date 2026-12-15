# Desktop Agent Client Roadmap（桌面端规划）

> **定位**：定义未来 Desktop 客户端（`apps/desktop`，尚未建工程）的产品定位、与 Web/Mobile 的能力分工及优先级；不替代 Web 契约（[19](./19-agent-frontend.md)）或 Mobile 规格（[36](./43-native-mobile-clients-architecture.md)）。

## 1. 多端角色与分工

```text
Host（NestJS + Run/SSE/HITL/Tool）
  ├── Web     全功能工作台（/agent）
  ├── Mobile  Native 壳（Android/iOS/Harmony，外出审批、简版 Workbench）
  └── Desktop Parity + 本机工作区读写、本机 Browser/Computer、stdio MCP、本机 Skills 目录
```

| 能力 | Web | Desktop | Mobile |
| --- | --- | --- | --- |
| 任务对话、Progress、HITL | ● | ● | ● |
| Workbench 深度预览 | ● 最佳 | ● | ○ 双 Tab 简版 |
| 本机工作区 / Browser / stdio MCP / 本机 Skills | ○（云端 Sandbox / HTTP MCP） | ●（P1 标配） | ○ 仅查看/审批 |
| 定时任务 | △ | ●（P2，依赖 Host L3） | ○ 通知 + 查看 |

## 2. Desktop 功能分档（P1–P4）

- **P1 标配（D-STD-1 ~ 13）**：Web `/agent` 核心 Parity + 本机工作区读写 + 本机 Browser/Computer（对齐 C8）+ stdio 本地 MCP（扩展 C4）+ 本机 Skills 目录（扩展 C6）+ 系统通知。
- **P2 差异化（D-P2-1 ~ 7）**：分档权限（仅本次/本会话/本工作区）、Reveal 交付物、任务模板、Goal 包装、跨端遥控（Mobile 远程触发 Desktop 本机执行）、定时任务 UI、简单/专家视图。
- **P3 / P4**：垂直数据库（P3）；企业多租户/SSO/审计、无审批全盘 Computer Use（P4 暂不做）。
- **非 Desktop 范畴**：Subagent / Swarm / 多 Worker 并行属 Host Kernel（L4），全端共用。

## 3. 演进链路（来时路）

| 阶段 / 时间 | 之前口径 | 变化原因 | 后来调整为 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **2026-10**<br>初版规划 | 包含 Subagent 规划；按 R1 单用户、保留 Debug/Context Tab | Subagent 属 Kernel 层；Host 已上线 Auth 且移除 Context Tab | 移出 Subagent；对齐多用户 Auth、去掉 Debug/Context Tab、修正 `doc 36/43` 引用 | 多端分工与现网 Host 能力保持一致 |

## 4. 关联文档

- [00-agent-core-roadmap.md](./00-agent-core-roadmap.md)、[36-mobile-agent-frontend.md](./43-native-mobile-clients-architecture.md)、[43-native-mobile-clients-architecture.md](./43-native-mobile-clients-architecture.md)。
