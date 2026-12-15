# 52. 用户 Token 用量账本（Token Usage Ledger）

> **定位**：按用户与调用来源异步持久化大模型及 Embedding Token 消耗，提供个人用量查询、Admin 全局排行与 Web Settings 用量面板；不阻塞主链路交付。

## 1. 架构与核心链路

```text
Chat / Compaction / Session Title / Memory Embedding
  └─> UsageService.record(input)   (try/catch 吞错告警，绝不拖垮主请求)
        └─> Prisma TokenUsageRecord (token_usage_records)
              ├─> GET /api/usage/me                    (@CurrentUser 个人 30 天/自定义窗口汇总)
              ├─> GET /api/admin/usage/summary         (@UseGuards(AdminGuard) 全局与 Top N 用户)
              └─> GET /api/admin/usage/users/:userId   (@UseGuards(AdminGuard) 指定用户)
```

- **核心模块**：`apps/api/src/usage/{usage.module,usage.controller,usage.service,usage.types}.ts`、`apps/web/src/features/agent/components/usage-settings-section.tsx`。

## 2. 关键契约与硬参数

### 2.1 数据模型（`apps/api/prisma/schema.prisma`）

- **`TokenUsageSource`**：`chat` \| `compaction` \| `session_title` \| `memory_embedding`。
- **`TokenUsageRecord`**：`userId`、`sessionId?`、`runId?`、`roundSequence?`、`source`、`provider`、`model`、`promptTokens`、`completionTokens`、`cachedTokens`、`totalTokens`、`isEstimated`、`createdAt`。
- **索引**：`[userId, createdAt DESC]`、`[createdAt DESC]`、`[runId]`。

### 2.2 接口与聚合口径（`UsageController` / `UsageService`）

- **时间窗口**：`from` / `to` 为合法 ISO 日期且 `from <= to`（缺省默认最近 `30` 天，`DEFAULT_WINDOW_DAYS = 30`）；非法参数返回 `400`。
- **Admin 分页上限**：`DEFAULT_ADMIN_TOP_USERS_LIMIT = 20`，`MAX_ADMIN_TOP_USERS_LIMIT = 100`。
- **汇总维度**：`totals`（总计 + `recordCount`）、`bySource`、`byModel`、`daily`（按日序列）。

## 3. 关键工程取舍与边界坑点

1. **Fail-open 异步记账**：`UsageService.record()` 内部对非负整数归一化，当 `totalTokens === 0 && cachedTokens === 0` 或无 `userId` 时直接跳过；数据库写入失败仅 `logger.warn`，绝不中断对话流。
2. **估算兜底标记**：供应商流式未返回真实 `usage`（如部分中断或兼容接口）时，`isEstimated = true` 记入估算 token，便于后续 FinOps 审计区分精确值与估算值。
3. **当前限制**：只做用量记录与展示，暂未接入单用户/单日硬性配额熔断。

## 4. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **初版上线**<br>2026-12 | 仅在日志与 `AgentRunStep` 记录局部 token | 无法按用户、模型、来源跨会话统计成本；用户端无用量感知 | 新增 `TokenUsageRecord` 表 + `UsageService` 全链路埋点 + Settings Usage Tab | 实现多用户可审计的 Token 账本与 Admin 成本视图 |

## 5. 配置与测试入口

- **前端入口**：`apps/web/src/features/agent/components/settings-dialog.tsx`（`usage` Tab）→ `usage-settings-section.tsx`。
- **单测**：`apps/api/test/unit/usage/`（如有）及 `pnpm --filter @harness/api typecheck`。
