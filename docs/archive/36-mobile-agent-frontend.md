# Mobile Agent Frontend（Native 三端 Parity 规格）

> **定位**：定义 Android / iOS / HarmonyOS 原生客户端与 Web `/agent` 的功能 Parity 矩阵、双 Tab Workbench 语义、鉴权连接与核心交互规格；工程结构见 [43-native-mobile-clients-architecture.md](../43-native-mobile-clients-architecture.md)。

## 1. 产品边界与现状

- **双 Tab 收敛**：与 Web 一致，三端 `WorkbenchTabResolver` 均已收敛为双 Tab：`activity`（实时跟随）与 `artifact`（文件）；`Sources / Report / Context / Debug` Tab 均不做。
- **鉴权与固定域名**：已上线手机号验证码登录 + `harness_session` Cookie；三端均固定连接线上域名 `https://pipishrimp.cn`（`HarnessAgentEndpoints.kt` / `.swift` / `PreviewLocalPreferences.ets`），不再由用户手填 `apiBaseUrl`。
- **Markdown 渲染**：正文走原生 Markdown（Android Markwon / iOS MarkdownUI），v1 不用 WebView；策略见 [46](./46-native-mobile-markdown-strategy.md)。

## 2. 核心 Parity 能力矩阵

| 域 | 能力摘要（对齐 Web `/agent`） | 现网状态 |
| --- | --- | --- |
| **M-SES** | 会话列表、创建、搜索、重命名、置顶、删除、刷新恢复、Deep Link (`harness://agent?session=`) | 主体落地 |
| **M-RUN / CONV** | Run 创建、SSE 重连与 `lastSeq` replay、流式 Text + 内联 `tool_activity`、Plan 浮标 | 主体落地 |
| **M-CMP / PND** | 模型/推理强度菜单、多附件（**保留草稿**）、**展开全屏编辑器**、**长粘贴转 TXT 附件**、**代码块一键复制**、HITL（Clarification/Approval）、Steer & Follow-up 队列 | 已落地（含 `2ca9f30`） |
| **M-ART / WB** | Workbench Bottom Sheet（不自动弹出，点击进入）、`activity`/`artifact` 双 Tab、Bash 只读终端、Artifact 版本切换/预览/下载/restore | 已落地（双 Tab） |
| **M-SET** | 主题、正文字号、手机号登录态、MCP Server CRUD/Test、Memory 与 Skills 入口 | 主体落地（Usage/Feedback/Zip 后续按需跟进） |

## 3. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **去 Expo 化**<br>2026-11 | 早期规划 Expo/RN；随后定 5 Tab Workbench + 无账号 + 手填 `apiBaseUrl` | 跨端性能与原生交互受限；5 Tab 冗余；手填 URL 门槛高 | 全面切换 Android/iOS/Harmony 原生；收敛 **2 Tab**；上线手机号登录与固定 `pipishrimp.cn` | 性能达标，入口极简 |
| **输入体验增强**<br>2026-12 | 上传覆盖草稿、小输入框难编辑长 prompt、无代码块复制 | 手机端长文本编辑与代码复用体验差 | 落地上传保留草稿、全屏编辑器、长粘贴转 TXT 与代码块复制（`2ca9f30`） | 对齐 Web 核心输入与阅读体验 |

## 4. 校验命令（实际可执行）

- **Contract & Gate A**：`pnpm --filter @harness/mobile-contract validate:gate-a`、`validate:markdown-golden`
- **KMP & Android**：`cd packages/mobile-core && ./gradlew :core-test:jvmTest :core-data:jvmTest`；`cd apps/android && ./gradlew testDebugUnitTest`
- **iOS**：`xcodebuild test`（详见 `.github/workflows/ci.yml`）
