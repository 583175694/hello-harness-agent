# C6 Skills（渐进式能力说明书）

> **定位**：将可复用的任务流程、输入约束与输出契约从 System Prompt 拆离为可按需加载的 Skill（`SkillRegistryService`、`skills.list` / `skills.read`、K5 `<skill_catalog>` / `<skills_context>` 注入与 Web Composer `/` 提及）。**不**扩大 Tool Policy 或 Sandbox 权限。

## 1. 架构与核心链路

```text
packages/bundled-skills/skills/<name>/{skill.json, instructions.md}
  └─> SkillRegistryService.loadBundledSkills() (启动加载 bundled/system；project/user/session 仅类型预留)
        ├─ 显式选中 (Run.skillNames / Composer /skill) → K5 注入完整 <skill_content>
        └─ 未显式选中 → K5 注入精简 <skill_catalog> (仅元数据) → 模型按需调用 skills.read(name)
```

- **核心模块**：`packages/bundled-skills/`（已内置 `skills/ai-ppt-html/`）、`apps/api/src/skills/{skills.controller,skill-registry.service}.ts`、`apps/api/src/tools/skills.*.ts`、`apps/web/src/features/agent/composer/`。

## 2. 关键契约与硬参数

| 项 | 现网契约 | 说明 |
| --- | --- | --- |
| **已实现来源** | 仅 **`bundled/system`**（`ai-ppt-html`） | `project`、`user`、`session/runtime` 仅在类型中预留，尚未实现持久化或加载 |
| **HTTP 接口** | `GET /api/skills` | 返回可用 Skill 元数据列表供 Web Composer 消费 |
| **模型工具** | `skills.list({ query?, limit? })` / `skills.read({ name })` | 服务端校验存在性与 `modelCallable`；`<skill_content>` XML 渲染 |
| **Run 协议** | `CreateRun` 携带 `skillNames[]` | 未知 Skill 校验拒绝；用户气泡回放已选 Skill |
| **未实现 Backlog** | 用户自定义 Skill、C10 Skills 市场、DB 持久化 | 暂不投入，待产品排期 |

## 3. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **Phase 1**<br>2026-10 | 全部工作流规范硬编码在 System Prompt | 提示词冗长、不同任务互相干扰 | 落地 `SkillRegistryService` + `skills.list/read` + Composer `/skill` | 建立渐进式 Skill 加载机制 |
| **首个内置 Skill**<br>2026-11 | `bundled-skills` 为空壳，线上 Catalog 为空 | 缺少真实业务场景承载复杂 16:9 排版规范 | 内置 `packages/bundled-skills/skills/ai-ppt-html/`（联动 AI PPT v2） | 线上 Catalog 不再为空，支撑 PPT 自由 HTML 路径 |

## 4. 配置与测试入口

- **单测**：`packages/bundled-skills/test/load-bundled-skills.spec.ts`、`apps/api/test/unit/skills/`。
