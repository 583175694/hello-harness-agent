# K4 Agent Task Semantics（`update_plan` 计划与投影）

> **定位**：规范模型自主控制的轻量任务计划工具 `update_plan`、服务端快照投影 `PlanSnapshot` 与只读上下文注入；**不**构建强一致独立任务编排器或自动完成闸门。

## 1. 架构与核心链路

```text
Model calls update_plan({ explanation?, plan: [{ step, status }] })
  └─> PlanHandler (校验 JSON/限额/最多 1 个 in_progress)
        ├─ 校验失败 → tool.failed → Tool Message 返回模型自愈（不终止 Run）
        └─ 校验成功 → 替换 Live Snapshot.plan → RunEventHub 广播 plan.updated
              ├─ 持久化至 AgentRunDetail.researchProjection.plan
              └─ 下一轮注入只读上下文：「当前计划（只读）：1. ... - status」
```

- **核心模块**：`apps/api/src/agent-runtime/plan.handler.ts`、`apps/api/src/agent-runtime/agent-runtime.service.ts`、`apps/api/src/projection/run-projection.archiver.ts`。

## 2. 关键契约与硬参数

| 项 | 现网契约 / 默认值 | 说明 |
| --- | --- | --- |
| **工具归属** | 内置控制工具，**不计入** investigation/delivery tool turn | 不进入普通工具卡片，仅在 Composer 上方展示计划浮标 |
| **步骤状态** | `'pending' \| 'in_progress' \| 'completed'` | 同一时刻最多 1 个 `in_progress`；`plan: []` 清除计划 |
| **协议限额** | `planStepsMax` / `planStepMaxLength` / `planJsonMaxBytes` | 定义于 `packages/agent-protocol/src/common/constants.ts` |
| **上下文注入** | 仅保留最新 1 份只读文本（替换而非追加历史版本） | 上下文压缩时保留最新计划 |
| **持久化位置** | `AgentRunDetail.researchProjection.plan` | 不新增独立 Prisma 表 |

## 3. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 变化原因 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **K4 初版 → 分层**<br>2026-09 ~ 10 | `PlanSnapshot` 存入 `AssistantAgentMetadata.plan` | `Message.metadata` 膨胀治理（见 [42](./42-agent-data-persistence-and-cutover.md)） | 迁入 `AgentRunDetail.researchProjection.plan` | 保持聊天记录轻量，计划随 Run 详情恢复 |

## 4. 配置与测试入口

- **单测**：`apps/api/test/unit/agent-runtime/plan.handler.spec.ts`。
