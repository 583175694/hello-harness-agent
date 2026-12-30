package com.harness.agent.ui

import com.harness.agent.BuildConfig
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowDownward
import androidx.compose.material3.Icon
import androidx.compose.material3.Surface
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.ui.platform.LocalContext
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.harness.agent.coreui.primitives.Badge
import com.harness.agent.coreui.primitives.AppScaffold
import com.harness.agent.coreui.primitives.AppText
import com.harness.agent.coreui.primitives.AppTextStyle
import com.harness.agent.ui.settings.SettingsGroup
import com.harness.agent.ui.settings.SettingsNavRow
import com.harness.agent.ui.settings.SettingsTopBar
import com.harness.agent.coreui.tokens.HarnessLayout
import com.harness.agent.coreui.tokens.LocalHarnessColors
import com.harness.agent.preview.PreviewAppPreferences
import com.harness.agent.coreui.feedback.LocalAppToast
import com.harness.agent.preview.PreviewSessionViewModel
import com.harness.agent.ui.chat.ConversationScrollOnEnterAndUserSendEffect
import com.harness.agent.ui.chat.isScrolledAwayFromBottom
import com.harness.agent.ui.chat.rememberConversationListState
import com.harness.agent.ui.chat.LoadOlderMessagesBanner
import com.harness.agent.ui.chat.ServiceBanner
import com.harness.agent.ui.chat.formatApiProblemToast
import com.harness.agent.ui.chat.ChatLandingHero
import com.harness.agent.ui.chat.ChatTopBar
import com.harness.agent.preview.PreviewUiAction
import com.harness.agent.ui.chat.ComposerStack
import com.harness.agent.preview.PreviewChromeFlags
import com.harness.agent.ui.chat.PlanFloatingCard
import com.harness.agent.ui.chat.rememberDismissKeyboard
import com.harness.agent.ui.chat.ConversationTurnRow
import com.harness.agent.ui.chat.SessionDrawerOverlay
import com.harness.agent.MainActivity
import com.harness.agent.ui.workbench.WorkbenchSheetOverlay
import com.harness.agent.model.ArtifactItem
import com.harness.agent.model.toReaderTarget
import com.harness.agent.model.ReaderTarget
import com.harness.agent.model.WorkbenchDeliverableFile
import kotlinx.coroutines.launch

@Composable
fun PreviewDevMenuScreen(
    viewModel: PreviewSessionViewModel,
    onOpenScenario: (String) -> Unit,
    onOpenSettings: () -> Unit,
    onBack: (() -> Unit)? = null,
) {
    val fixtures =
        remember(viewModel.fixtures) {
            viewModel.fixtures.sortedWith(
                compareBy({ MainActivity.demoFixtureSortRank(it.fileName) }, { it.fileName }),
            )
        }
    val colors = LocalHarnessColors.current
    AppScaffold(
        topBar = {
            if (onBack != null) {
                SettingsTopBar(title = "演示场景", onBack = onBack)
            }
        },
    ) {
        Column(
            modifier =
                Modifier
                    .fillMaxSize()
                    .background(colors.canvas)
                    .verticalScroll(rememberScrollState())
                    .padding(top = 8.dp, bottom = 16.dp),
            verticalArrangement = Arrangement.spacedBy(HarnessLayout.settingsGroupGap),
        ) {
            SettingsGroup(sectionLabel = "快捷") {
                SettingsNavRow(
                    title = "设置",
                    onClick = onOpenSettings,
                    showDivider = false,
                    modifier = Modifier.testTag("dev-menu-settings"),
                )
            }
            SettingsGroup(sectionLabel = "场景") {
                fixtures.forEachIndexed { index, item ->
                    SettingsNavRow(
                        title = item.title,
                        onClick = { onOpenScenario(item.fileName) },
                        showDivider = index < fixtures.lastIndex,
                        modifier = Modifier.testTag("dev-menu-fixture-${item.fileName}"),
                    )
                }
            }
        }
    }
}

@Composable
fun PreviewChatShellScreen(
    viewModel: PreviewSessionViewModel,
    preferences: PreviewAppPreferences,
    fixtureFileName: String,
    onLoadDemoFixture: () -> Unit = {},
    onOpenSettings: () -> Unit,
    onOpenLogin: () -> Unit = {},
    onOpenReportReader: (title: String, markdown: String) -> Unit,
    onOpenArtifactReader: (ReaderTarget) -> Unit,
) {
    val context = LocalContext.current
    val state by viewModel.sessionState.collectAsState()
    val toast = LocalAppToast.current
    var pendingLandingMaterialization by remember { mutableStateOf(false) }
    val imagePicker =
        rememberLauncherForActivityResult(ActivityResultContracts.GetMultipleContents()) { uris ->
            if (uris.isEmpty()) return@rememberLauncherForActivityResult
            val currentImages = state.composer.attachmentItems.count { it.mediaType.startsWith("image/") }
            val remaining = (MAX_IMAGE_ATTACHMENTS - currentImages).coerceAtLeast(0)
            if (remaining == 0) {
                toast.show("最多上传 $MAX_IMAGE_ATTACHMENTS 张图片")
                return@rememberLauncherForActivityResult
            }
            val selected =
                if (uris.size > remaining) {
                    toast.show("最多上传 $MAX_IMAGE_ATTACHMENTS 张图片，已选择前 $remaining 张")
                    uris.take(remaining)
                } else {
                    uris
                }
            if (state.scenarioId == com.harness.agent.ui.chat.ComposerDraftSessionTransition.LANDING_SESSION_KEY) {
                pendingLandingMaterialization = true
            }
            viewModel.uploadComposerAttachments(context.contentResolver, selected) { msg ->
                toast.show(msg)
            }
        }
    val documentPicker =
        rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
            if (uris.isEmpty()) return@rememberLauncherForActivityResult
            val currentFiles = state.composer.attachmentItems.count { !it.mediaType.startsWith("image/") }
            val remaining = (MAX_FILE_ATTACHMENTS - currentFiles).coerceAtLeast(0)
            if (remaining == 0) {
                toast.show("最多上传 $MAX_FILE_ATTACHMENTS 个文件")
                return@rememberLauncherForActivityResult
            }
            val selected =
                if (uris.size > remaining) {
                    toast.show("最多上传 $MAX_FILE_ATTACHMENTS 个文件，已选择前 $remaining 个")
                    uris.take(remaining)
                } else {
                    uris
                }
            if (state.scenarioId == com.harness.agent.ui.chat.ComposerDraftSessionTransition.LANDING_SESSION_KEY) {
                pendingLandingMaterialization = true
            }
            viewModel.uploadComposerAttachments(context.contentResolver, selected) { msg ->
                toast.show(msg)
            }
        }
    val modelCatalog by viewModel.composerModelCatalog.collectAsState()
    val skillPickerNames by viewModel.skillPickerNames.collectAsState()
    val skillPickerItems by viewModel.skillPickerItems.collectAsState()
    val drawerOpen by viewModel.drawerOpen.collectAsState()
    val drawerSessions by viewModel.drawerSessions.collectAsState()
    val drawerRefreshing by viewModel.drawerRefreshing.collectAsState()
    val menuTarget by viewModel.sessionMenuTarget.collectAsState()
    val selectedSessionId by viewModel.selectedSessionId.collectAsState()
    val inDraftMode = selectedSessionId?.startsWith("draft-") == true
    val scope = rememberCoroutineScope()
    var workbenchOpen by remember { mutableStateOf(false) }
    var focusedToolStepId by remember { mutableStateOf<String?>(null) }

    LaunchedEffect(state.scenarioId) {
        workbenchOpen = false
        focusedToolStepId = null
        if (viewModel.coreEngineActive) {
            viewModel.syncWorkbenchOpenFromUi(false)
        }
    }
    LaunchedEffect(state.uiHints.workbenchFocusedToolCallId) {
        val toolId = state.uiHints.workbenchFocusedToolCallId
        if (viewModel.coreEngineActive && !toolId.isNullOrBlank()) {
            focusedToolStepId = toolId
        }
    }
    LaunchedEffect(state.uiHints.workbenchFocusHint) {
        val hint = state.uiHints.workbenchFocusHint
        if (viewModel.coreEngineActive && !hint.isNullOrBlank()) {
            toast.show(hint)
            viewModel.clearWorkbenchFocusHint()
        }
    }
    LaunchedEffect(viewModel.coreEngineActive) {
        if (!viewModel.coreEngineActive) return@LaunchedEffect
        viewModel.apiErrorToasts.collect { message ->
            toast.show(message)
            if (message.contains("登录", ignoreCase = true) ||
                message.contains("401", ignoreCase = true) ||
                message.contains("AUTH_REQUIRED", ignoreCase = true)
            ) {
                preferences.refreshSessionTokenPresence()
            }
        }
    }
    LaunchedEffect(state.scenarioId, state.problemTitle, state.problemDetail) {
        if (viewModel.coreEngineActive) return@LaunchedEffect
        formatApiProblemToast(state.problemTitle, state.problemDetail)?.let { message ->
            toast.show(message)
        }
    }

    PreviewChatShellLayout(
        state = state,
        fixtureFileName = fixtureFileName,
        previewReduceMotion = preferences.reduceMotion,
        workbenchOpen = workbenchOpen,
        focusedToolStepId = focusedToolStepId,
        onWorkbenchOpenChange = { open ->
            workbenchOpen = open
            if (!open) focusedToolStepId = null
            if (viewModel.coreEngineActive) {
                viewModel.syncWorkbenchOpenFromUi(open)
            }
        },
        onOpenWorkbenchFromProcess = { toolId ->
            focusedToolStepId = toolId
            workbenchOpen = true
            if (viewModel.coreEngineActive) {
                val runId = state.workbench.runId ?: state.scenarioId
                viewModel.focusWorkbenchToolCall(runId, toolId)
                viewModel.syncWorkbenchOpenFromUi(true)
            }
        },
        drawerOpen = drawerOpen,
        drawerSessions = drawerSessions,
        drawerRefreshing = drawerRefreshing,
        menuTarget = menuTarget,
        onOpenDrawer = { viewModel.setDrawerOpen(true) },
        onCloseDrawer = { viewModel.setDrawerOpen(false) },
        onRefreshDrawer = { viewModel.refreshDrawerSessions() },
        onReconnect = { viewModel.onNetworkRestored() },
        onNewConversation = {
            if (!viewModel.startNewConversation(state.sessionDrawer.draftTitle)) {
                toast.show("已在新对话中")
            }
        },
        newConversationEnabled = !inDraftMode,
        onSelectSession = { viewModel.selectSession(it) },
        onLongPressSession = { viewModel.openSessionMenu(it) },
        onDismissMenu = { viewModel.dismissSessionMenu() },
        onRenameSession = { id, title -> viewModel.renameSession(id, title) },
        onTogglePin = { id -> viewModel.togglePinSession(id) },
        onDeleteSession = { id -> viewModel.deleteSession(id) },
        onOpenSettings = {
            viewModel.setDrawerOpen(false)
            onOpenSettings()
        },
        composerBlock = preferences.resolveComposerBlock(),
        onOpenLogin = {
            viewModel.setDrawerOpen(false)
            onOpenLogin()
        },
        onLoadDemoFixture = onLoadDemoFixture,
        onOpenReportReader = { title, markdown ->
            workbenchOpen = false
            if (viewModel.coreEngineActive) {
                viewModel.syncWorkbenchOpenFromUi(false)
            }
            onOpenReportReader(title, markdown)
        },
        onOpenArtifactReader = { target ->
            workbenchOpen = false
            if (viewModel.coreEngineActive) {
                viewModel.syncWorkbenchOpenFromUi(false)
            }
            onOpenArtifactReader(target)
        },
        onReply = if (viewModel.coreEngineActive) viewModel::replyAction else null,
        onPreviewAction = viewModel::applyPreviewAction,
        onRefreshWorkbench =
            if (viewModel.coreEngineActive) {
                viewModel::openWorkbenchPanel
            } else {
                viewModel::refreshWorkbench
            },
        onLoadOlderMessages = viewModel::loadOlderMessages,
        onLoadOlderSessionSummaries = viewModel::loadOlderSessionSummaries,
        onRestoreArtifactVersion = { restoreId, expectedId ->
            if (viewModel.coreEngineActive) {
                viewModel.restoreArtifactVersion(restoreId, expectedId)
            } else {
                toast.show("Preview：已确认恢复（未写服务器）")
            }
        },
        onBeginArtifactRevision = { artifactId ->
            workbenchOpen = false
            if (viewModel.coreEngineActive) {
                viewModel.syncWorkbenchOpenFromUi(false)
                viewModel.beginArtifactRevision(artifactId)
            } else {
                toast.show("Preview：已预填修改草稿（未写服务器）")
            }
        },
        onClearComposerRevisionSeed = viewModel::clearComposerRevisionSeed,
        onDownloadDeliverable = { file ->
            if (viewModel.coreEngineActive) {
                scope.launch {
                    viewModel
                        .downloadArtifactTarget(file.toReaderTarget())
                        .onSuccess { payload ->
                            com.harness.agent.util.DeliverableExporter
                                .shareBytes(context, payload.bytes, payload.fileName, payload.contentType)
                                .onFailure { toast.show(it.message ?: "无法分享文件") }
                        }
                        .onFailure { toast.show(it.message ?: "下载失败") }
                }
            }
        },
        useCoreAttachments = viewModel.coreEngineActive,
        pendingLandingMaterialization = pendingLandingMaterialization,
        onConsumeLandingMaterialization = { pendingLandingMaterialization = false },
        onUploadPastedText = { text ->
            val currentFiles = state.composer.attachmentItems.count { !it.mediaType.startsWith("image/") }
            if (currentFiles >= MAX_FILE_ATTACHMENTS) {
                toast.show("超出数量限制，文件最多 $MAX_FILE_ATTACHMENTS 个")
            } else {
                val fileName =
                    com.harness.agent.ui.chat.ComposerPasteHelper.nextPastedTextFileName(
                        state.composer.attachmentItems.map { it.fileName },
                    )
                if (state.scenarioId == com.harness.agent.ui.chat.ComposerDraftSessionTransition.LANDING_SESSION_KEY) {
                    pendingLandingMaterialization = true
                }
                if (viewModel.coreEngineActive) {
                    viewModel.uploadPastedTextAttachment(fileName, text) { msg ->
                        toast.show(msg)
                    }
                } else {
                    viewModel.applyPreviewAction(PreviewUiAction.AddAttachment(fileName))
                }
                toast.show("已将超长文本转为 $fileName")
            }
        },
        onPickImageAttachment = {
            val currentImages = state.composer.attachmentItems.count { it.mediaType.startsWith("image/") }
            if (currentImages >= MAX_IMAGE_ATTACHMENTS) {
                toast.show("最多上传 $MAX_IMAGE_ATTACHMENTS 张图片")
            } else {
                imagePicker.launch("image/*")
            }
        },
        onPickDocumentAttachment = {
            val currentFiles = state.composer.attachmentItems.count { !it.mediaType.startsWith("image/") }
            if (currentFiles >= MAX_FILE_ATTACHMENTS) {
                toast.show("最多上传 $MAX_FILE_ATTACHMENTS 个文件")
            } else {
                documentPicker.launch(arrayOf("*/*"))
            }
        },
        modelCatalog = modelCatalog,
        skillPickerNames = skillPickerNames,
        skillPickerItems = skillPickerItems,
        onSkillSheetOpen = viewModel::onComposerSkillSheetOpen,
        onWorkbenchFollowModeChange = viewModel::setWorkbenchFollowMode,
        coreEngineWorkbench = viewModel.coreEngineActive,
    )
}

/** Gate A 整屏快照：固定初始态（Drawer 关闭；Workbench 可选，无 Replay 进度）。 */
private const val MAX_IMAGE_ATTACHMENTS = 9
private const val MAX_FILE_ATTACHMENTS = 4

@Composable
fun PreviewChatShellSnapshot(
    state: com.harness.agent.model.ActiveSessionState,
    fixtureFileName: String,
    workbenchOpen: Boolean = false,
    modifier: Modifier = Modifier,
) {
    PreviewChatShellLayout(
        modifier = modifier,
        state = state,
        fixtureFileName = fixtureFileName,
        workbenchOpen = workbenchOpen,
        focusedToolStepId = null,
        onWorkbenchOpenChange = {},
        onOpenWorkbenchFromProcess = {},
        drawerOpen = false,
        drawerSessions = state.sessionDrawer.sessions,
        drawerRefreshing = false,
        menuTarget = null,
        onOpenDrawer = {},
        onCloseDrawer = {},
        onRefreshDrawer = {},
        onNewConversation = {},
        onSelectSession = {},
        onLongPressSession = {},
        onDismissMenu = {},
        onRenameSession = { _, _ -> },
        onTogglePin = {},
        onDeleteSession = {},
        onOpenSettings = {},
        onOpenReportReader = { _, _ -> },
        onOpenArtifactReader = {},
        onRefreshWorkbench = {},
    )
}

@Composable
private fun PreviewChatShellLayout(
    state: com.harness.agent.model.ActiveSessionState,
    fixtureFileName: String,
    modifier: Modifier = Modifier,
    previewReduceMotion: Boolean = false,
    workbenchOpen: Boolean,
    focusedToolStepId: String? = null,
    onWorkbenchOpenChange: (Boolean) -> Unit,
    onOpenWorkbenchFromProcess: (String) -> Unit = {},
    drawerOpen: Boolean,
    drawerSessions: List<com.harness.agent.model.SessionDrawerItem>,
    drawerRefreshing: Boolean,
    menuTarget: com.harness.agent.model.SessionDrawerItem?,
    onOpenDrawer: () -> Unit,
    onCloseDrawer: () -> Unit,
    onRefreshDrawer: () -> Unit,
    onReconnect: () -> Unit = {},
    onNewConversation: () -> Unit = {},
    newConversationEnabled: Boolean = true,
    onSelectSession: (String) -> Unit,
    onLongPressSession: (com.harness.agent.model.SessionDrawerItem) -> Unit,
    onDismissMenu: () -> Unit,
    onRenameSession: (String, String) -> Unit,
    onTogglePin: (String) -> Unit,
    onDeleteSession: (String) -> Unit,
    onOpenSettings: () -> Unit,
    composerBlock: com.harness.agent.preview.PreviewComposerBlockKind = com.harness.agent.preview.PreviewComposerBlockKind.NONE,
    onOpenLogin: () -> Unit = {},
    onLoadDemoFixture: () -> Unit = {},
    onOpenReportReader: (title: String, markdown: String) -> Unit,
    onOpenArtifactReader: (ReaderTarget) -> Unit,
    onReply: ((String, String) -> Unit)? = null,
    onPreviewAction: (PreviewUiAction) -> Unit = {},
    onRefreshWorkbench: () -> Unit = {},
    onLoadOlderMessages: () -> Unit = {},
    onLoadOlderSessionSummaries: () -> Unit = {},
    onRestoreArtifactVersion: (restoreArtifactId: String, expectedCurrentArtifactId: String) -> Unit = { _, _ -> },
    onBeginArtifactRevision: (artifactId: String) -> Unit = {},
    onDownloadDeliverable: (WorkbenchDeliverableFile) -> Unit = {},
    onClearComposerRevisionSeed: () -> Unit = {},
    useCoreAttachments: Boolean = false,
    pendingLandingMaterialization: Boolean = false,
    onConsumeLandingMaterialization: () -> Unit = {},
    onUploadPastedText: (String) -> Unit = {},
    onPickImageAttachment: () -> Unit = {},
    onPickDocumentAttachment: () -> Unit = {},
    modelCatalog: List<com.harness.agent.model.ComposerModelOption> =
        com.harness.agent.model.PREVIEW_COMPOSER_MODELS,
    skillPickerNames: List<String> = emptyList(),
    skillPickerItems: List<com.harness.agent.model.ComposerSkillOption> = emptyList(),
    onSkillSheetOpen: () -> Unit = {},
    onWorkbenchFollowModeChange: (String) -> Unit = {},
    coreEngineWorkbench: Boolean = false,
) {
    val colors = LocalHarnessColors.current
    val dismissKeyboard = rememberDismissKeyboard()
    val layoutScope = rememberCoroutineScope()
    val isLanding = state.conversation.isEmpty()

    androidx.activity.compose.BackHandler(enabled = drawerOpen) {
        onCloseDrawer()
    }
    var serviceBannerDismissed by rememberSaveable(state.scenarioId) { mutableStateOf(false) }
    var composerChromeHeightPx by remember { mutableIntStateOf(0) }
    val density = LocalDensity.current
    val conversationListState = rememberConversationListState()
    val conversation = state.conversation
    ConversationScrollOnEnterAndUserSendEffect(
        listState = conversationListState,
        conversation = conversation,
        sessionKey = state.scenarioId,
        hasLoadOlderHeader = state.canLoadOlderMessages,
    )

    var previousScenarioId by remember { mutableStateOf(state.scenarioId) }
    LaunchedEffect(state.scenarioId) {
        val materializedFromLanding =
            previousScenarioId == com.harness.agent.ui.chat.ComposerDraftSessionTransition.LANDING_SESSION_KEY &&
                state.scenarioId != previousScenarioId &&
                pendingLandingMaterialization
        previousScenarioId = state.scenarioId
        if (!materializedFromLanding) {
            dismissKeyboard()
        }
    }

    LaunchedEffect(drawerOpen, workbenchOpen) {
        if (drawerOpen || workbenchOpen) {
            dismissKeyboard()
        }
    }

    LaunchedEffect(conversationListState.isScrollInProgress) {
        if (conversationListState.isScrollInProgress) {
            dismissKeyboard()
        }
    }

    Box(
        modifier =
            modifier
                .fillMaxSize()
                .background(colors.canvas),
    ) {
        // 键盘弹起时 imePadding 已包含底部安全区；再叠加 navigationBarsPadding 会多留一条空白。
        Column(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .imePadding(),
        ) {
            ChatTopBar(
                title = state.title,
                connectionState = state.chrome.connectionState,
                runSummary = state.chrome.runSummary,
                workbenchBadge = state.workbench.workbenchCount,
                onOpenDrawer = {
                    dismissKeyboard()
                    onOpenDrawer()
                },
                onNewConversation = {
                    dismissKeyboard()
                    onNewConversation()
                },
                onOpenWorkbench = {
                    dismissKeyboard()
                    onRefreshWorkbench()
                    onWorkbenchOpenChange(true)
                },
            )
            val contentTapInteraction = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
            Box(
                Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .clickable(
                        interactionSource = contentTapInteraction,
                        indication = null,
                    ) {
                        dismissKeyboard()
                    },
            ) {
                Column(Modifier.fillMaxSize()) {
                    if (!serviceBannerDismissed && state.chrome.serviceState != "ready") {
                        ServiceBanner(
                            serviceState = state.chrome.serviceState,
                            onRetry = { serviceBannerDismissed = false; onReconnect() },
                            onDismiss = { serviceBannerDismissed = true },
                        )
                    }
                    Box(
                        modifier =
                            Modifier
                                .weight(1f)
                                .fillMaxWidth(),
                        contentAlignment = if (isLanding) Alignment.Center else Alignment.TopStart,
                    ) {
                        when {
                            isLanding ->
                                ChatLandingHero(
                                    welcomeText = "欢迎回来，想从哪里开始？",
                                    showDemoEntry =
                                        BuildConfig.USE_PREVIEW_PORT &&
                                            state.scenarioId == "empty-landing",
                                    onOpenDemo = onLoadDemoFixture,
                                )
                            else ->
                                Box(Modifier.fillMaxSize()) {
                                LazyColumn(
                                    state = conversationListState,
                                    modifier = Modifier.fillMaxSize(),
                                    contentPadding = PaddingValues(start = 12.dp, end = 12.dp, top = 14.dp, bottom = 10.dp),
                                    verticalArrangement = Arrangement.spacedBy(HarnessLayout.chatListTurnSpacing),
                                ) {
                                    if (state.canLoadOlderMessages) {
                                        item(key = "load-older") {
                                            LoadOlderMessagesBanner(
                                                loading = state.loadingOlderMessages,
                                                onClick = onLoadOlderMessages,
                                            )
                                        }
                                    }
                                    items(
                                        items = conversation,
                                        key = { item -> item.id },
                                    ) { item ->
                                        ConversationTurnRow(
                                            richParts = state.richReplies[item.id].orEmpty(),
                                            onReply = onReply?.takeIf { com.harness.agent.ui.chat.isPersistedReply(item.id) },
                                            canRegenerate = onReply != null && com.harness.agent.ui.chat.canRegenerateReply(
                                                item.id, conversation.lastOrNull()?.id, state.composer.submitting,
                                            ),
                                            item = item,
                                            previewReduceMotion = previewReduceMotion,
                                            onOpenWorkbenchStep = onOpenWorkbenchFromProcess,
                                            onOpenArtifact = { artifact -> onOpenArtifactReader(artifact.toReaderTarget()) },
                                            onOpenUserAttachment = { attachment ->
                                                onOpenArtifactReader(attachment.toReaderTarget())
                                            },
                                        )
                                    }
                                    item(key = "conversation-tail-spacer") {
                                        Spacer(Modifier.height(28.dp))
                                    }
                                }
                                Box(
                                    Modifier
                                        .align(Alignment.TopCenter)
                                        .fillMaxWidth()
                                        .height(44.dp)
                                        .background(
                                            Brush.verticalGradient(
                                                0.0f to colors.canvas,
                                                0.25f to colors.canvas.copy(alpha = 0.92f),
                                                0.55f to colors.canvas.copy(alpha = 0.56f),
                                                0.82f to colors.canvas.copy(alpha = 0.18f),
                                                1.0f to colors.canvas.copy(alpha = 0f),
                                            ),
                                        ),
                                )
                                Box(
                                    Modifier
                                        .align(Alignment.BottomCenter)
                                        .fillMaxWidth()
                                        .height(44.dp)
                                        .background(
                                            Brush.verticalGradient(
                                                0.0f to colors.canvas.copy(alpha = 0f),
                                                0.18f to colors.canvas.copy(alpha = 0.18f),
                                                0.45f to colors.canvas.copy(alpha = 0.56f),
                                                0.75f to colors.canvas.copy(alpha = 0.92f),
                                                1.0f to colors.canvas,
                                            ),
                                        ),
                                )
                                val showScrollToBottom by remember(conversationListState) {
                                    derivedStateOf { conversationListState.isScrolledAwayFromBottom() }
                                }
                                androidx.compose.animation.AnimatedVisibility(
                                    visible = showScrollToBottom,
                                    enter = fadeIn(),
                                    exit = fadeOut(),
                                    modifier =
                                        Modifier
                                            .align(Alignment.BottomEnd)
                                            .padding(end = 14.dp, bottom = 14.dp),
                                ) {
                                    val scrollBtnInteraction = remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
                                    Box(
                                        modifier =
                                            Modifier
                                                .size(36.dp)
                                                .clip(CircleShape)
                                                .background(colors.surface, CircleShape)
                                                .border(1.dp, colors.composerBorder, CircleShape)
                                                .clickable(
                                                    interactionSource = scrollBtnInteraction,
                                                    indication = null,
                                                ) {
                                                    layoutScope.launch {
                                                        val target =
                                                            (conversationListState.layoutInfo.totalItemsCount - 1)
                                                                .coerceAtLeast(0)
                                                        conversationListState.animateScrollToItem(target)
                                                    }
                                                },
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        Icon(
                                            imageVector = Icons.Rounded.ArrowDownward,
                                            contentDescription = "回到底部",
                                            modifier = Modifier.size(18.dp),
                                            tint = colors.secondary,
                                        )
                                    }
                                }
                                }
                        }
                    }
                }
            }
            ComposerStack(
                state = state.composer,
                workbenchOpen = workbenchOpen,
                previewReduceMotion = previewReduceMotion,
                composerBlock = composerBlock,
                onLoginClick = onOpenLogin,
                onPreviewAction = onPreviewAction,
                useCoreAttachments = useCoreAttachments,
                pendingLandingMaterialization = pendingLandingMaterialization,
                onConsumeLandingMaterialization = onConsumeLandingMaterialization,
                onUploadPastedText = onUploadPastedText,
                onPickImageAttachment = onPickImageAttachment,
                onPickDocumentAttachment = onPickDocumentAttachment,
                modelCatalog = modelCatalog,
                skillPickerNames = skillPickerNames,
                skillPickerItems = skillPickerItems,
                onSkillSheetOpen = onSkillSheetOpen,
                onClearComposerRevisionSeed = onClearComposerRevisionSeed,
                draftPersistenceKey = state.scenarioId,
                modifier =
                    Modifier.onSizeChanged { size ->
                        composerChromeHeightPx = size.height
                    },
            )
        }

        val composer = state.composer
        val planOverlayEnabled =
            composer.showPlan &&
                !workbenchOpen &&
                composer.mode != "clarification" &&
                composer.mode != "hitl" &&
                (coreEngineWorkbench || PreviewChromeFlags.showPlanOverlay)
        if (planOverlayEnabled) {
            val planBottomInset = with(density) { composerChromeHeightPx.toDp() } + 8.dp
            Box(
                modifier =
                    Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .padding(bottom = planBottomInset),
                contentAlignment = Alignment.BottomCenter,
            ) {
                when {
                    composer.plan != null ->
                        PlanFloatingCard(
                            plan = composer.plan,
                            lockCollapsed = workbenchOpen,
                        )
                    else -> Badge(text = "Plan 执行中")
                }
            }
        }

        WorkbenchSheetOverlay(
            visible = workbenchOpen,
            state = state.workbench,
            followMode = state.uiHints.followMode,
            isRunActive = state.composer.submitting || state.workbench.toolExecutions.any { it.status == "running" },
            onFollowModeChange = onWorkbenchFollowModeChange,
            previewReduceMotion = previewReduceMotion,
            onDismiss = { onWorkbenchOpenChange(false) },
            onOpenReportReader = {
                val markdown = state.workbench.reportMarkdown.orEmpty()
                onOpenReportReader(state.title, markdown)
            },
            onOpenArtifactReader = { onOpenArtifactReader(it.toReaderTarget()) },
            onRestoreArtifactVersion = onRestoreArtifactVersion,
            onBeginArtifactRevision = onBeginArtifactRevision,
            onDownloadDeliverable = onDownloadDeliverable,
            initialFocusedToolId = focusedToolStepId,
        )

        SessionDrawerOverlay(
            visible = drawerOpen,
            sessions = drawerSessions,
            refreshing = drawerRefreshing,
            menuTarget = menuTarget,
            previewReduceMotion = previewReduceMotion,
            onClose = onCloseDrawer,
            onNewConversation = onNewConversation,
            newConversationEnabled = newConversationEnabled,
            onRefresh = onRefreshDrawer,
            canLoadMore = state.canLoadOlderSessionSummaries || state.loadingOlderSessionSummaries,
            loadingMore = state.loadingOlderSessionSummaries,
            onLoadMore = onLoadOlderSessionSummaries,
            onSelectSession = onSelectSession,
            onLongPressSession = onLongPressSession,
            onDismissMenu = onDismissMenu,
            onRenameSession = onRenameSession,
            onTogglePin = onTogglePin,
            onDeleteSession = onDeleteSession,
            onOpenSettings = onOpenSettings,
        )
    }
}

