# Native Mobile 客户端架构与 Parity 规格（Android + iOS + HarmonyOS）

> **定位**：统一规范原生三端（Android / iOS / HarmonyOS）的共享核心分层（`packages/mobile-core` + `packages/mobile-contract`）、Web Parity 能力、各端真实工程结构与 Markdown 渲染策略。Android 内测发布见 [49-android-internal-release.md](./49-android-internal-release.md)。

## 1. 总体架构与三端现实

```text
packages/mobile-contract   (design-tokens.json, 18 个 Preview fixtures, run-events S1–S3 golden, markdown-golden)
        │
        ├──> packages/mobile-core (KMP: :core-api, :core-auth, :core-data, :core-engine, :core-test)
        │      ├──> apps/android (minSdk 26, Compose + 手工 DI AgentSessionPortModule, 3 模块: :app/:core-ui/:macrobenchmark)
        │      └──> apps/ios     (iOS 17+, SwiftUI + @Observable + xcodegen, 链接 HarnessMobileCore.xcframework)
        │
        └──> apps/harmony (ArkTS + ArkUI; 因 ohosArm64 工具链暂占位，当前运行 ArkTS 自研引擎 HarmonyMobileEngine.ets)
```

## 2. 关键契约与硬参数

### 2.1 三端工程与 Parity 能力

- **连接与鉴权**：三端均固定连接线上域名 `https://pipishrimp.cn`（`HarnessAgentEndpoints.kt` / `.swift` / `PreviewLocalPreferences.ets`），采用手机号验证码登录 + `harness_session` Cookie。
- **Workbench 双 Tab**：与 Web 一致，三端 `WorkbenchTabResolver` 收敛为 **`activity`**（实时跟随）与 **`artifact`**（文件）；`Sources / Report / Context / Debug` Tab 均不做；输出中不自动弹出 Workbench。
- **Core 归约与输入增强**：`RunLiveReducer.kt` 基于 `blocks` 归约（`100ms` 节流，`PreferRicherBlocksTest` 保护）；`2ca9f30` 已在三端落地 **上传保留草稿、展开全屏编辑器、长粘贴转 TXT 附件、代码块一键复制**。

### 2.2 三端 Markdown 渲染策略（`46` / `47` 合并）

| 端 | 现网引擎与实现 | 边界与冻结规则 |
| --- | --- | --- |
| **Android** | **Markwon `4.6.2`**（`core` + `ext-tables` + `ext-strikethrough` + `linkify`）+ `MarkdownFencedCodeSplitter` | 代码块拆出由 Compose `MarkdownCodeBlockCard` 渲染（含一键复制）；已移除自研 `MarkdownBody.kt` |
| **iOS** | **`swift-markdown-ui` ≥ 2.4**（`HarnessMarkdownTheme.swift` + `HarnessCodeBlockView`） | 与 Web Streamdown GFM 语义对齐；Report v1 不用 WebView |
| **HarmonyOS** | `apps/harmony/entry/src/main/ets/coreui/ChatMarkdown.ets`（手写 line-split, **FROZEN M3**） | 禁止扩展新 block/GFM 表格语法（仅允许 bugfix 与不改 parser 的代码块 UI 复制对齐）；待排期 cmark-gfm NAPI POC |

## 3. 演进链路（来时路，简述）

| 阶段 | 之前做法 → 遇到问题 | 现网改法 → 效果 |
| --- | --- | --- |
| **架构与 DI** | 早期规划 Expo/RN；切原生后规划 Android 6 模块 + Hilt、4/5 Tab、手填 URL、`ohosArm64` NAPI | 弃 Expo；Android 简化为 3 模块 + 手工 DI；Harmony 先跑 ArkTS 引擎；收敛 **2 Tab** + 手机号登录 + 固定 `pipishrimp.cn` |
| **Markdown 与输入** | 三端各自手写 block parser（缺表格/换行）；手机端长文本粘贴与代码复用体验差 | Android/iOS 切 Markwon/MarkdownUI，Harmony 冻结手写 parser；三端补齐草稿保留、全屏编辑、长粘贴转 TXT 与代码复制（`2ca9f30`） |

## 4. 校验命令（实际可执行）

- `pnpm --filter @harness/mobile-contract validate:gate-a` & `validate:markdown-golden`
- `cd packages/mobile-core && ./gradlew :core-test:jvmTest :core-data:jvmTest`
- `cd apps/android && ./gradlew testDebugUnitTest`（iOS 见 `.github/workflows/ci.yml` 的 `xcodebuild test`）
