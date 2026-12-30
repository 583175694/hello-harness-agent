# 原生移动端与 Web 差距审核

基于 f84dd12 及审核时工作区的 Web 改动。对照用户实际能操作的入口、请求载荷和会话恢复行为。行号用于定位，Web 正在修改时优先按方法名查找。未连接生产账号，未做真机交互、视觉或性能验收。

**发布建议**　鸿蒙先解决真实登录、联网和退出。iOS、Android 先解决用户看不到的附件仍会发送的问题，Android 同时处理上传异常。三端最值得优先补齐的 Web 操作是任务运行中追加消息。

下文 K 指 packages/mobile-core/core-engine/src/commonMain/kotlin/com/harness/mobile/core/engine，A 指 apps/android/app/src 下对应 source set 的 kotlin/com/harness/agent，I 指 apps/ios/Harness，H 指 apps/harmony/entry/src/main/ets，W 指 apps/web/src。P0 为建议阻断发布，P1 为高影响问题，P2 为体验或功能缺口。除明确标注实测外，均为源代码走查。

## 第一阶段整改跟踪

下文 P0、P1、P2 和原验证记录保留审核时的发现。第一阶段已完成以下代码调整，发布前仍需真机验收。

| 原问题 | 修复及回归测试 |
| --- | --- |
| P0 1 隐藏附件 | KMP 只提交可见 ID，并过滤乐观消息。切换会话或身份使之前的上传结果失效。ComposerAttachmentRequestTest 用模拟 HTTP 服务检查实际请求体。iOS 增加上传中占位和失败提示，ComposerPasteAndDraftTests 覆盖删除与空列表。鸿蒙也清除附件和修订上下文。 |
| P0 2–4 鸿蒙登录、联网、退出 | 默认启用 Core，显式选择演示场景才读取示例。声明 INTERNET。只有有效用户与 Cookie 同时返回才提交身份。退出立即清理本地状态，并向服务端请求注销。凭据仅在进程内保存，离线注销无法确认服务端撤销。 |
| P1 Android 上传异常 | 单个文件读取或上传失败时提示并继续，切换会话停止原批次，透传协程取消。未知大小时最多读取 20 MB 加一个字节。AttachmentUploadTest 覆盖大小边界、异常和取消。 |

独立回归命令如下，均在仓库根目录执行。

```bash
(cd packages/mobile-core && bash gradlew :core-test:jvmTest :core-data:jvmTest)
(cd apps/android && bash gradlew :app:testProductionDebugUnitTest :app:compilePreviewDebugUnitTestKotlin)
(cd apps/ios && xcodebuild test -project Harness.xcodeproj -scheme Harness -destination 'platform=iOS Simulator,name=iPhone 17' -only-testing:HarnessTests/ComposerPasteAndDraftTests CODE_SIGNING_ALLOWED=NO)
node --test apps/harmony/scripts/core-session.test.mjs
```

Android 预览快照现在只注册到 testPreview。生产单测通过不能替代 Paparazzi 快照验收。鸿蒙测试使用模拟 NetworkKit，正式 HAP 的权限、短信、Cookie 和换号返回栈仍需真机确认。

## 第二阶段整改跟踪

以下四项复用第一阶段的测试命令。Android 和 iOS 共用的运行恢复逻辑由 MobileRecoveryTest 连接本地 HTTP 服务验证，原生单测覆盖发送条件和生命周期。鸿蒙通过模拟 NetworkKit 执行实际引擎代码。

| 场景 | 已修复行为 | 发布前真机复验 |
| --- | --- | --- |
| 运行中追加 | 停止与追加分开。仅允许纯文字追加，可在队列中调整或撤回。服务端返回 kind=run 时只创建一次任务。 | 慢任务中追加两条，调整一条并撤回另一条。任务结束瞬间再发，确认只出现一条。 |
| 弱网重连 | 断流按退避策略恢复，重新获取快照并按游标续接。终态停止订阅。 | 网络切换、长时间离线后手动重连，检查中文拆包和重复事件。 |
| 后台恢复 | 暂停本地订阅，保留服务端任务。回到前台重新同步，忽略过期回调。 | 后台分别等待任务运行和完成，再切回前台。检查最终回答及停止按钮。 |
| 附件失败重试 | 上传失败保留当前草稿的本地数据。取得文件 ID 后复查服务端状态，解析失败时重试解析。失败项可移除。 | 分别在上传前、取得 ID 后断网，检查重试次数、附件数量及切换会话后的隔离。 |

本阶段未覆盖进程被系统终止后恢复本地文件。鸿蒙仍需正式 HAP 构建与真机验证。

## 第三阶段整改跟踪

本阶段按确认的范围处理 P1 登录态恢复、P2 回复操作和待发附件清理。沿用第一阶段的回归命令。修改共享引擎后，先在 packages/mobile-core 运行 `bash gradlew :core-engine:assembleCore-engineReleaseXCFramework` 再构建 iOS Release。

| 场景 | 已实现 | 发布前复验 |
| --- | --- | --- |
| 登录态恢复 | 有凭据时启动校验 /api/auth/me，收到会话鉴权错误后复核，网络错误保留凭据。iOS 迁移至 Keychain，校验登录响应和凭据后更新资料。鸿蒙过期草稿仅在同账号重新登录后恢复。 | 用过期凭据、离线、换号和旧版升级分别验证。iOS 检查迁移成功后旧值被移除，写入失败时保留旧值。 |
| 回复重生成和失败重试 | 仅最新且已持久化的助手回复可重生成。服务端按消息 ID 复用原问题、附件和技能，返回新的消息 ID 后替换原问答。 | 验证多轮历史、空正文失败回复和正在执行任务的入口。创建请求失败且无消息 ID 时从保留的草稿重发。 |
| 反馈 | 对已保存的回复点赞、点踩或撤销。 | 对历史回复提交反馈并撤销，刷新 Web 复核目标消息。 |
| 待发附件 | 移除或切会话时请求清理未绑定文件。解析失败按服务端 ID 清理，发送中的文件受保护。 | 分别移除上传中、解析失败和已就绪的文件，确认已发送消息仍可下载。 |

自动化覆盖共享 HTTP 请求、原生入口条件、凭据迁移逻辑及模拟 NetworkKit。鸿蒙凭据仍仅存在进程内。文件清理为尽力请求，离线时不持久化删除队列。正式 HAP、签名真机和跨端真实账号验收待执行。

## P0 发布前处理

### 1. iOS、Android 切回原会话会发送隐藏附件（共享引擎实测）

在 A 会话上传文件 f1，等就绪后切到 B，再返回 A。两端切换时清空本地展示列表。只发文字，预期请求不含附件。用本地 HTTP 模拟服务运行 DefaultHarnessMobileEngine，调用 selectSession(a)、uploadComposerAttachment、selectSession(b)、selectSession(a)、submitComposer("just text", attachmentIds = emptyList())，截获 POST /api/agent/sessions/a/runs 的以下字段。

```json
{"content":"just text","model":"m","reasoningEffort":"off","attachmentIds":["f1"]}
```

这是原会话内的意外发送，未观察到 f1 被发到 B。测试在抓到请求后主动返回 400，没有执行真实任务。原生 UI 的清空行为由代码确认。

- I/Core/CoreAgentSessionPort.swift 107–123、220–230，A/production/port/CoreAgentSessionPort.kt 117–152、315–322 分别清显示列表、再把当前可见 ID 传入引擎。
- K/SessionEngineController.kt 145–158、699–703、760–775 保留按会话分组的队列，并在显式空列表时用旧队列回填。乐观消息也直接取全部 pendingRefs。Web 的 W/app.tsx handleSubmit 直接映射当前 attachments。
- 建议引擎统一提供可见列表。显式空列表必须表示不发送附件，乐观消息按同一组 ID 过滤。自动化断言覆盖切回后空发、只选新文件、上传途中切换、删除后旧回调到达。

### 2. 鸿蒙默认进入示例，登录成功提示可能完全来自本地

H/entryability/EntryAbility.ets 6 直接启动 PreviewChatPage。H/preview/PreviewLocalPreferences.ets 34–36 默认关闭 Core。H/pages/PreviewChatPage.ets 176–184 无 core 参数时加载 empty-landing.json。H/pages/PreviewLoginPage.ets 218–247 在该分支只检查输入长度就提示已发码和已登录。唯一写 true 的入口在 PreviewConnectionPage.ets 59，未找到常规页面跳转到该页。这里没有获得真实服务授权。

建议用构建配置分离演示和正式入口。验收用全新安装，确认验证码通过后端验证，错误码不能登录，登录后可看到同一账号在 Web 创建的会话。

### 3. 鸿蒙缺少联网权限，切到 Core 也不足以完成联调

apps/harmony/entry/src/main/module.json5 9–13 仅声明 GET_NETWORK_INFO。H/core/HarnessAgentHttp.ets 和 HarmonyCoreAuth.ets 依赖 NetworkKit HTTP。按[华为 HTTP 数据请求指南](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides-V13/http-request-V13/)需要 ohos.permission.INTERNET。补齐后检查最终 HAP 权限和真实设备上的配置、登录、会话列表、流式请求。

### 4. 鸿蒙 Core 退出后保留旧身份凭据

H/pages/PreviewSettingsPage.ets 157–166 只调用 updateAuth(null)。H/preview/PreviewLocalPreferences.ets 44–58 仍会凭非空 token 判定已登录，H/core/HarnessAgentHttp.ets 29–34 继续发送 Cookie。未找到服务端 logout 调用。Web 在 W/features/auth/account-section.tsx 82 调 logout。

建议退出时请求服务端注销，无论网络是否成功都清本地 token、资料、共享引擎、订阅和草稿，丢弃旧请求回调。先用 A 登录再离线退出，恢复网络后检查无 A 凭据，登录 B 不显示 A 内容。另需明确重启策略，当前 token 只存在进程内。

## P1 高影响问题

| 范围 | 触发、影响及定位 | 修复验收 |
| --- | --- | --- |
| Android 上传异常 | A/production/port/CoreAgentSessionPort.kt 239–249 上传失败后重新抛出，切换会话也会抛错。A/main/preview/PreviewSessionViewModel.kt 224–237、252–254 在 viewModelScope.launch 中未捕获，存在进程崩溃风险。286–290 对大小未知的流先读完整内容再检查 20 MB。 | 逐文件捕获错误，保留协程取消语义，限长读取。断网、文件失效、切会话和未知大小超限都不得闪退。多选其中一个失败仍可处理其余文件。 |
| iOS 慢上传 | I/Preview/ComposerStackView.swift 535 检查 uploading，但 I/Core/CoreAgentSessionPort.swift 12–19、164–197 只在完成后加入 ready。I/Preview/PreviewSessionStore.swift 266–271 用 try? 忽略抛错。慢网下先发送可能缺文件，迟到的文件进入下一轮。 | 选择即创建带草稿标识的上传项。失败可见、可重试。限制网速后立即发送，确保未就绪附件不会被静默漏发。对照 W/features/agent/components/conversation.tsx 3489。 |
| 鸿蒙跨会话状态 | H/core/HarmonyMobileEngine.ets 274–285、423–433 切换和新建未同步清理附件数组及 composerRevisionContext，605–609 又写入请求。apps/api/src/runs/run-command.service.ts 129 按会话校验附件，旧 ID 可能使新任务失败。 | 按会话隔离附件和修订上下文。A 上传、选择历史版、切 B 或新建后，检查请求不含 A 的字段。 |
| 三端运行中追加 | W/app.tsx handleSubmit 调 submitPendingInput，W/features/agent/components/conversation.tsx 218 提供“提交后续消息”。移动端已有队列接口，但运行时主按钮只执行停止。见 A/main/ui/chat/ComposerStack.kt 495、568–574，I/Preview/ComposerStackView.swift 580–582、650、683–687、764，H/preview/PreviewComposerBar.ets 352–358、503–511。 | 分开停止和追加操作。慢任务中输入文字可入队、转为调整或撤回。运行刚结束时处理 kind=run，保留草稿。追加接口只传文字，不能静默清掉待发附件，见 K/SessionEngineController.kt 741–753。 |
| 鸿蒙流式与断线恢复 | H/core/HarnessAgentHttp.ets 315–344 注册 dataReceive 却调用普通 request，每块重建解码器。H/core/HarmonyMobileEngine.ets 1331–1341、1381–1401 流结束后若快照仍运行，未重新订阅，正常结束路径还保留 sseBusy，前台恢复可能被去重拦下。Web 有 observeRunConnection 和手动重连，K/RunObserverLoop.kt 86–148 有重连预算。 | 按[华为流式接口说明](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides-V13/http-request-V13/)使用 requestInStream，按连接保留解码器。断流时释放旧观察状态，按游标续接。验证中文拆包、非终态断流、重复事件、后台完成。 |
| 登录态恢复 | I/Core/CoreServices.swift 7–30 将会话值写入 UserDefaults。I/Core/CoreAuthApi.swift 47–58 缺 Cookie 仍返回用户，I/Preview/PreviewAppPreferences.swift 55 仅凭缓存资料判断登录。Android 同时检查本地 token，但两端都未找到 Web 启动时 getMe 的等价请求。 | iOS 用 Keychain 并迁移旧值，缺凭据不提交新身份。冷启动与 401 后校验身份，区分离线和过期，保留未发送文字。 |

## P2 Web 功能差距

三端已有会话管理、模型选择、技能、澄清、工具审批、工作台、交付物阅读、版本恢复、MCP 和记忆的实现。鸿蒙下表按 Core 代码评估，入口问题另计。未发现等价入口表示本次在生产调用链中未找到，不推断为后端不支持。

| 场景 | Web 对照 | iOS、Android、鸿蒙缺口及建议 |
| --- | --- | --- |
| 回复操作 | W/app.tsx 的 regenerateMessage、submitMessageFeedback | 三端 ConversationPatterns 支持复制，未发现对应重生成及反馈调用。优先支持失败重试、对指定消息重生成，保留原上下文。 |
| 引用文件管理 | W/app.tsx 的 retryAttachment、deleteFile | Web 可重试解析和请求删除。K/SessionEngineController.kt 706 只删本地队列，KMP 数据层有 deleteFile 却未在该链路调用。鸿蒙 HarmonyMobileEngine.ets 501 也只改本地数组。补齐失败状态和取消清理，区分待发文件与已发文件。 |
| 富消息与行情图表 | W/features/agent/slots/message-widgets.ts 5–17、rich-message-response.tsx 26–35 | Web 识别工具 widgets 及旧行情数据，未知类型显示回退卡。三端未找到对应结构化渲染链。先让非文本结果有摘要和可打开的详情，再做交互图表，同时验收流式和历史消息。 |
| 演示文稿 | W/features/agent/components/conversation.tsx 2997、W/app.tsx 的 buildPptPrompt、workbench-views.tsx 的 exportArtifactPptx | 可选技能或下载已有 PPTX 不等同于选择主题、从 HTML 演示稿导出 PPTX。建议先补导出和失败重试。 |
| 交付物链接 | W/features/agent/components/artifact-share-dialog.tsx 104、142、164 | 三端有文件导出能力，未发现创建限时链接、改有效期和撤销入口。优先让用户能在手机撤销 Web 发出的链接。 |
| 账号绑定 | W/features/auth/account-section.tsx 64 | 三端有手机验证码界面，未发现从已有账号绑定手机号的同等流程。先确认存量未绑定用户规模。 |

### HTML 交付物在三端的差异

Web 的 W/features/agent/components/deliverable-document-preview.tsx 171–178 使用预览 URL 加载页面。Android 的 A/main/ui/reader/PreviewReaderScreen.kt 234–278 同样从 URL 加载，首个请求附带凭据。iOS 的 I/Preview/PreviewSettingsViews.swift 1140–1171 把字节转成 HTML 字符串，以空 baseURL 加载，含相对资源的文档有缺图风险。鸿蒙 H/pages/PreviewReaderPage.ets 104–125 明确将 HTML 标记为不支持。建议用同一份含相对图片、图表和多页切换的演示稿验收，确保无法内联时有可用的外部打开方式。

## 验证记录和回归顺序

- Web 定向执行 src/app.test.tsx 的 follow-up、submitPendingInput、isolates pendingInputs 用例。4 项通过，覆盖回车追加、流式更新不中断排队、任务结束时回退和跨会话队列隔离。未执行其余 45 项。

- 共享引擎执行 `bash gradlew --offline :core-test:jvmTest :core-data:jvmTest --rerun-tasks`。82 + 15 项通过，零跳过。额外在临时目录注入本地 HTTP 测试捕获隐藏附件请求，移除注入后重跑原 core-test 通过。已有 SessionAttachmentQueueTest 只检查引擎内队列隔离，不能证明 UI 可见列表与请求一致。
- Android 执行 `:app:testProductionDebugUnitTest`，Gradle 自动安装本机缺少的 SDK Platform 36。ProductionDebug 编译通过。67 项中 14 项普通单测通过，53 项 Paparazzi 快照测试失败。首个异常在 Renderer.configureBuildProperties（Renderer.kt 213），随后 52 项报 sessionParamsBuilder 尚未初始化。没有得到可用的图像比对结果。app/build.gradle.kts 99–102 将 src/previewTest/kotlin 注册到公共 test，导致生产单测也加载预览快照。优先分开测试源集并修复渲染器初始化，保留独立生产用例。未验证 Release 签名包。
- iOS 使用工作区已有 XCFramework，执行 Harness Release 通用 iOS Simulator 无签名构建成功。未重新打包 XCFramework，不能据此推断设备端验证通过。
- 鸿蒙同步资源后 `node apps/harmony/scripts/assert-preview-fixtures.mjs` 通过 18 份示例数据字段检查。当前环境未找到 hvigorw，未编译 HAP。当前 .github/workflows/ci.yml 123–147 也只覆盖资源校验。
- `pnpm --filter @harness/mobile-contract validate:gate-a` 失败。10 个必选场景、5 个 Markdown 样例通过。verify-gate-a-invariants.mjs 610 仍读取 src/test 下快照，实际在 src/previewTest，另有 verify-gate-a-ui-regression-static.mjs、verify-gate-a-ui-states.mjs 同类路径。脚本还报告三端减少动效开关缺失、Android 依赖隔离不符。app/build.gradle.kts 122–125 是 core-api 通用、其余三个模块限 production，应明确预览包能否依赖纯 DTO，再调整校验。不能把脚本失败解读为所有快照已运行并失败。

建议按以下顺序建立正式包回归用例。

1. 首装、错误验证码、真实登录、Web 创建的会话可见、离线退出、换号、重启。核验请求身份、旧数据清除和无演示数据。
2. 选择附件后立刻发送、上传中切会话、切回发送纯文字、删除后再发送、部分失败。对比界面附件、请求 ID 和最终消息。
3. 在 Web 发起长任务，手机追加、撤回、审批、切后台。切换 Wi-Fi 和蜂窝网络后检查增量文本、终态和 Web 一致。
4. 同一条包含行情卡、引用、图片和多版本交付物的历史会话，在三端打开、导出、恢复旧版并从 Web 复查。随后测试小屏键盘遮挡、大字体、读屏、减少动效和长会话滚动。
