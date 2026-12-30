package com.harness.agent.ui.chat

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.content.MediaType
import androidx.compose.foundation.content.ReceiveContentListener
import androidx.compose.foundation.content.consume
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.content.hasMediaType
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.input.TextFieldLineLimits
import androidx.compose.foundation.text.input.rememberTextFieldState
import androidx.compose.foundation.text.input.setTextAndPlaceCursorAtEnd
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ArrowUpward
import androidx.compose.material.icons.rounded.CloseFullscreen
import androidx.compose.material.icons.rounded.OpenInFull
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import com.harness.agent.coreui.motion.harnessPressOpacity
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.harness.agent.coreui.primitives.AppButton
import com.harness.agent.coreui.primitives.AppText
import com.harness.agent.coreui.primitives.AppTextStyle
import com.harness.agent.coreui.primitives.Badge
import com.harness.agent.coreui.primitives.HarnessIconButton
import com.harness.agent.coreui.primitives.HarnessIconButtonShape
import com.harness.agent.coreui.tokens.HarnessLayout
import com.harness.agent.coreui.tokens.LocalHarnessColors
import com.harness.agent.model.ClarificationFixture
import com.harness.agent.model.ComposerModelOption
import com.harness.agent.model.ComposerSkillOption
import com.harness.agent.model.ComposerState
import com.harness.agent.model.canSubmitText
import com.harness.agent.model.PREVIEW_COMPOSER_MODELS
import com.harness.agent.model.ToolApprovalFixture
import com.harness.agent.preview.PreviewComposerBlockKind
import com.harness.agent.preview.PreviewUiAction

@Composable
fun ComposerStack(
    state: ComposerState,
    modifier: Modifier = Modifier,
    workbenchOpen: Boolean = false,
    previewReduceMotion: Boolean = false,
    composerBlock: PreviewComposerBlockKind = PreviewComposerBlockKind.NONE,
    onLoginClick: () -> Unit = {},
    onPreviewAction: (PreviewUiAction) -> Unit = {},
    useCoreAttachments: Boolean = false,
    pendingLandingMaterialization: Boolean = false,
    onConsumeLandingMaterialization: () -> Unit = {},
    onUploadPastedText: (String) -> Unit = {},
    onPickImageAttachment: () -> Unit = {},
    onPickDocumentAttachment: () -> Unit = {},
    modelCatalog: List<ComposerModelOption> = PREVIEW_COMPOSER_MODELS,
    skillPickerNames: List<String> = emptyList(),
    skillPickerItems: List<ComposerSkillOption> = emptyList(),
    onSkillSheetOpen: () -> Unit = {},
    onClearComposerRevisionSeed: () -> Unit = {},
    draftPersistenceKey: Any? = null,
) {
    val colors = LocalHarnessColors.current
    var attachmentOpen by rememberSaveable { mutableStateOf(false) }
    var modelOpen by rememberSaveable { mutableStateOf(false) }
    var skillOpen by rememberSaveable { mutableStateOf(false) }
    var modelId by rememberSaveable(state.selectedModelLabel) {
        mutableStateOf(resolveModelIdFromFixtureLabel(state.selectedModelLabel))
    }
    var reasoningEffort by rememberSaveable(state.selectedModelLabel) {
        mutableStateOf(resolveReasoningFromFixtureLabel(state.selectedModelLabel))
    }
    val catalog = modelCatalog.ifEmpty { PREVIEW_COMPOSER_MODELS }
    val modelLabel = formatComposerModelChip(modelId, reasoningEffort, catalog)
    val dismissKeyboard = rememberDismissKeyboard()

    LaunchedEffect(catalog) {
        if (catalog.none { it.id == modelId }) {
            modelId = catalog.first().id
            reasoningEffort = coerceReasoningForModel(modelId, reasoningEffort, catalog)
        }
    }

    LaunchedEffect(skillOpen) {
        if (skillOpen) {
            onSkillSheetOpen()
        }
    }

    LaunchedEffect(attachmentOpen, modelOpen, skillOpen) {
        if (attachmentOpen || modelOpen || skillOpen) {
            dismissKeyboard()
        }
    }

    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .background(colors.canvas)
                .padding(horizontal = 12.dp)
                .padding(bottom = HarnessLayout.composerChromeBottomExtra),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        ComposerBlockBanner(
            kind = composerBlock,
            onLoginClick = onLoginClick,
        )
        Box(Modifier.fillMaxWidth()) {
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(HarnessLayout.bubbleRadius))
                        .border(1.dp, colors.composerBorder, RoundedCornerShape(HarnessLayout.bubbleRadius))
                        .background(colors.surface),
            ) {
                Column(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                when (state.mode) {
                    "clarification" ->
                        state.clarification?.let {
                            ClarificationPanel(
                                fixture = it,
                                submitting = state.submitting,
                                onCancelRun = { onPreviewAction(PreviewUiAction.CancelRun) },
                                onSubmit = { onPreviewAction(PreviewUiAction.SubmitClarification(it)) },
                            )
                        }
                    "hitl" ->
                        state.toolApproval?.let {
                            ToolApprovalPanel(
                                fixture = it,
                                submitting = state.submitting,
                                onCancelRun = { onPreviewAction(PreviewUiAction.CancelRun) },
                                onReject = { onPreviewAction(PreviewUiAction.RejectTools) },
                                onApprove = { onPreviewAction(PreviewUiAction.ApproveTools) },
                            )
                        }
                    else -> {
                        if (state.followUps.isNotEmpty()) {
                            FollowUpQueuePanel(
                                items = state.followUps,
                                modifier = Modifier.heightIn(max = 144.dp).verticalScroll(rememberScrollState()),
                                onSend = { onPreviewAction(PreviewUiAction.SendFollowUp(it)) },
                                onDismiss = { onPreviewAction(PreviewUiAction.DismissFollowUp(it)) },
                            )
                        }
                        state.attachmentItems.filter { it.status == "failed" }.forEach { item ->
                            Text("重试上传 · ${item.fileName}", color = colors.primary, maxLines = 1,
                                modifier = Modifier.clickable { onPreviewAction(PreviewUiAction.RetryAttachment(item.id)) })
                        }
                        ComposerSkillChips(
                            skills = state.selectedSkills,
                            onRemoveSkill = { skill -> onPreviewAction(PreviewUiAction.RemoveSkill(skill)) },
                        )
                        ComposerAttachmentStrip(
                            fileNames = state.attachmentNames,
                            items = state.attachmentItems,
                            onRemoveAttachment = { id -> onPreviewAction(PreviewUiAction.RemoveAttachment(id)) },
                        )
                        ComposerInputRow(
                            state = state,
                            onOpenAttachments = { attachmentOpen = true },
                            onOpenModelMenu = { modelOpen = true },
                            modelLabel = modelLabel,
                            modelId = modelId,
                            reasoningEffort = reasoningEffort,
                            inputBlocked = composerBlock != PreviewComposerBlockKind.NONE,
                            onPreviewAction = onPreviewAction,
                            onClearComposerRevisionSeed = onClearComposerRevisionSeed,
                            onDismissKeyboard = dismissKeyboard,
                            draftPersistenceKey = draftPersistenceKey,
                            pendingLandingMaterialization = pendingLandingMaterialization,
                            onConsumeLandingMaterialization = onConsumeLandingMaterialization,
                            onUploadPastedText = onUploadPastedText,
                        )
                    }
                }
                }
            }
        }
    }

    ComposerAuxiliarySheets(
        modelOpen = modelOpen,
        onModelOpenChange = { modelOpen = it },
        skillOpen = skillOpen,
        onSkillOpenChange = { skillOpen = it },
        attachmentOpen = attachmentOpen,
        onAttachmentOpenChange = { attachmentOpen = it },
        selectedModelId = modelId,
        reasoningEffort = reasoningEffort,
        onModelIdChange = { id ->
            modelId = id
            reasoningEffort = coerceReasoningForModel(id, reasoningEffort, catalog)
        },
        modelCatalog = catalog,
        skillPickerNames = skillPickerNames,
        skillPickerItems = skillPickerItems,
        selectedSkills = state.selectedSkills,
        onReasoningChange = { reasoningEffort = it },
        onSkillPicked = { skill ->
            if (skill in state.selectedSkills) {
                onPreviewAction(PreviewUiAction.RemoveSkill(skill))
            } else {
                onPreviewAction(PreviewUiAction.AddSkill(skill))
            }
        },
        onAttachmentPicked = { onPreviewAction(PreviewUiAction.AddAttachment(it)) },
        useCoreAttachments = useCoreAttachments,
        onPickImageAttachment = onPickImageAttachment,
        onPickDocumentAttachment = onPickDocumentAttachment,
        previewReduceMotion = previewReduceMotion,
    )
}

@Composable
private fun ClarificationPanel(
    fixture: ClarificationFixture,
    submitting: Boolean,
    onCancelRun: () -> Unit,
    onSubmit: (String) -> Unit,
) {
    var answer by rememberSaveable(fixture.question) { mutableStateOf("") }
    val colors = LocalHarnessColors.current
    Column(
        modifier = Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.Top,
        ) {
            Text(
                text = fixture.question,
                color = colors.secondary,
                fontSize = 15.sp,
                lineHeight = 21.sp,
                modifier = Modifier.weight(1f),
            )
            Text(
                text = "取消",
                color = colors.muted,
                fontSize = 13.sp,
                modifier =
                    Modifier
                        .clickable(enabled = !submitting, onClick = onCancelRun)
                        .padding(top = 1.dp),
            )
        }
        if (fixture.options.isNotEmpty()) {
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                fixture.options.forEach { opt ->
                    Badge(
                        text = opt,
                        modifier =
                            Modifier
                                .semantics { role = Role.Button }
                                .clickable(enabled = !submitting) {
                                    onSubmit(opt)
                                },
                    )
                }
            }
        }
        if (fixture.allowFreeText) {
            val trimmed = answer.trim()
            val canSubmit = !submitting && trimmed.isNotEmpty()
            val submitAnswer = {
                if (canSubmit) {
                    onSubmit(trimmed)
                    answer = ""
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = answer,
                    onValueChange = { answer = it },
                    modifier = Modifier.weight(1f),
                    enabled = !submitting,
                    placeholder = { Text("其他…", color = colors.muted, fontSize = 14.sp) },
                    maxLines = 1,
                    textStyle = TextStyle(fontSize = 14.sp),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                    keyboardActions = KeyboardActions(onSend = { submitAnswer() }),
                )
                AppButton(
                    text = "提交",
                    onClick = submitAnswer,
                    enabled = canSubmit,
                    modifier = Modifier.defaultMinSize(minWidth = 64.dp, minHeight = 40.dp),
                )
            }
        }
    }
}

@Composable
private fun ToolApprovalPanel(
    fixture: ToolApprovalFixture,
    submitting: Boolean,
    onCancelRun: () -> Unit,
    onReject: () -> Unit,
    onApprove: () -> Unit,
) {
    val colors = LocalHarnessColors.current
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(HarnessLayout.bubbleRadius))
                .border(1.dp, colors.composerBorder, RoundedCornerShape(HarnessLayout.bubbleRadius))
                .background(colors.surface)
                .padding(14.dp),
    ) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(bottom = 8.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            AppText(text = fixture.title, style = AppTextStyle.Title, modifier = Modifier.weight(1f))
            AppText(
                text = "取消运行",
                style = AppTextStyle.Caption,
                modifier = Modifier.clickable(enabled = !submitting, onClick = onCancelRun),
            )
        }
        var expandedItemId by rememberSaveable(fixture.items.size) { mutableStateOf<String?>(null) }
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .height(1.dp)
                    .background(colors.composerBorder),
        )
        fixture.items.forEach { item ->
            val expanded = expandedItemId == item.itemId
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .padding(top = 12.dp)
                        .clip(RoundedCornerShape(HarnessLayout.panelRadius))
                        .background(colors.terminalBg)
                        .padding(12.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    AppText(text = item.toolName, style = AppTextStyle.Muted, modifier = Modifier.weight(1f))
                    AppText(
                        text = if (expanded) "收起" else "展开",
                        style = AppTextStyle.Link,
                        modifier =
                            Modifier.clickable {
                                expandedItemId = if (expanded) null else item.itemId
                            },
                    )
                }
                if (expanded) {
                    AppText(text = item.command, style = AppTextStyle.Body, modifier = Modifier.padding(top = 8.dp))
                }
            }
        }
        fixture.sandboxNote?.let {
            AppText(text = it, style = AppTextStyle.Muted, modifier = Modifier.padding(top = 8.dp))
        }
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            HitlActionButton(
                text = "拒绝",
                filled = false,
                onClick = onReject,
                modifier = Modifier.weight(1f),
                enabled = !submitting,
            )
            HitlActionButton(
                text = "批准执行",
                filled = true,
                onClick = onApprove,
                modifier = Modifier.weight(1f),
                enabled = !submitting,
            )
        }
    }
}

@Composable
private fun HitlActionButton(
    text: String,
    filled: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val colors = LocalHarnessColors.current
    Box(
        modifier =
            modifier
                .height(40.dp)
                .clip(RoundedCornerShape(HarnessLayout.controlRadius))
                .background(if (filled) colors.primary else colors.rejection)
                .clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = text,
            color = if (filled) colors.primaryForeground else colors.rejectionText,
            fontSize = 13.sp,
            fontWeight = FontWeight.Medium,
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ComposerInputRow(
    state: ComposerState,
    modelLabel: String,
    modelId: String,
    reasoningEffort: String,
    onOpenAttachments: () -> Unit,
    onOpenModelMenu: () -> Unit,
    inputBlocked: Boolean = false,
    onPreviewAction: (PreviewUiAction) -> Unit,
    onClearComposerRevisionSeed: () -> Unit = {},
    onDismissKeyboard: () -> Unit = {},
    draftPersistenceKey: Any? = null,
    pendingLandingMaterialization: Boolean = false,
    onConsumeLandingMaterialization: () -> Unit = {},
    onUploadPastedText: (String) -> Unit = {},
) {
    val colors = LocalHarnessColors.current
    val running = state.submitting || state.composerTextMode == "steer"
    val enabled = state.composerTextMode != "disabled" && state.mode != "hitl" && !inputBlocked
    val placeholder =
        if (running) {
            "输入后续消息…"
        } else {
            when (state.composerTextMode) {
                "clarification" -> "回答确认问题以继续……"
                "disabled" -> "正在取消当前任务……"
                else -> "描述你想完成的任务……"
            }
        }
    val sessionKey = (draftPersistenceKey ?: state.composerTextMode).toString()
    val textFieldState = rememberTextFieldState()
    var draftsBySession by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var previousSessionKey by remember { mutableStateOf(sessionKey) }
    var measuredLineCount by remember { mutableIntStateOf(1) }
    var expandedEditorOpen by rememberSaveable { mutableStateOf(false) }

    LaunchedEffect(sessionKey) {
        if (sessionKey != previousSessionKey) {
            val transition =
                ComposerDraftSessionTransition.resolve(
                    oldKey = previousSessionKey,
                    newKey = sessionKey,
                    currentDraft = textFieldState.text.toString(),
                    draftsBySession = draftsBySession,
                    pendingLandingMaterialization = pendingLandingMaterialization,
                )
            draftsBySession = transition.draftsBySession
            if (transition.draft != textFieldState.text.toString()) {
                textFieldState.setTextAndPlaceCursorAtEnd(transition.draft)
            }
            if (transition.consumedMaterialization) {
                onConsumeLandingMaterialization()
            }
            previousSessionKey = sessionKey
        }
    }

    LaunchedEffect(state.revisionDraftSeed) {
        val seed = state.revisionDraftSeed?.trim().orEmpty()
        if (seed.isNotEmpty()) {
            textFieldState.setTextAndPlaceCursorAtEnd(seed)
            onClearComposerRevisionSeed()
        }
    }

    val receiveContentListener =
        remember(enabled, onUploadPastedText) {
            ReceiveContentListener { transferableContent ->
                if (!enabled || !transferableContent.hasMediaType(MediaType.PlainText)) {
                    return@ReceiveContentListener transferableContent
                }
                val clip = transferableContent.clipEntry.clipData
                val pastedBuilder = StringBuilder()
                for (i in 0 until clip.itemCount) {
                    val itemText = clip.getItemAt(i).text
                    if (!itemText.isNullOrEmpty()) {
                        pastedBuilder.append(itemText)
                    }
                }
                val pastedText = pastedBuilder.toString()
                if (ComposerPasteHelper.exceedsLongPasteThreshold(pastedText)) {
                    onUploadPastedText(pastedText)
                    transferableContent.consume { true }
                } else {
                    transferableContent
                }
            }
        }

    val currentText = textFieldState.text.toString()
    var sending by remember(sessionKey) { mutableStateOf(false) }
    val canSend = enabled && !sending && state.canSubmitText(currentText)
    val stopOnly = running && currentText.isBlank()
    val canPressSend = enabled && (stopOnly || canSend)

    fun triggerSubmit(closeExpanded: Boolean = false) {
        when {
            stopOnly -> onPreviewAction(PreviewUiAction.StopRun)
            canSend -> {
                onDismissKeyboard()
                sending = true
                val submittedText = textFieldState.text.toString()
                onPreviewAction(
                    PreviewUiAction.SendComposerText(
                        text = submittedText,
                        modelId = modelId,
                        reasoningEffort = reasoningEffort,
                        skillNames = state.selectedSkills,
                        onResult = { ok ->
                            sending = false
                            if (ok && previousSessionKey == sessionKey && textFieldState.text.toString() == submittedText) {
                                textFieldState.setTextAndPlaceCursorAtEnd("")
                                draftsBySession = draftsBySession - sessionKey
                                if (closeExpanded) {
                                    expandedEditorOpen = false
                                }
                            }
                        },
                    ),
                )
            }
        }
    }

    if (expandedEditorOpen) {
        Dialog(
            onDismissRequest = { expandedEditorOpen = false },
            properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
        ) {
            BackHandler(enabled = true) { expandedEditorOpen = false }
            Surface(
                modifier =
                    Modifier
                        .fillMaxSize()
                        .statusBarsPadding()
                        .imePadding(),
                color = colors.surface,
            ) {
                Column(modifier = Modifier.fillMaxSize()) {
                    Row(
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = "编辑内容",
                            color = colors.primary,
                            fontSize = 16.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Spacer(modifier = Modifier.weight(1f))
                        Box(
                            modifier =
                                Modifier
                                    .size(34.dp)
                                    .clip(CircleShape)
                                    .background(colors.subtle)
                                    .clickable { expandedEditorOpen = false },
                            contentAlignment = Alignment.Center,
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.CloseFullscreen,
                                contentDescription = "收起输入框",
                                tint = colors.secondary,
                                modifier = Modifier.size(16.dp),
                            )
                        }
                    }
                    HorizontalDivider(color = colors.border)
                    BasicTextField(
                        state = textFieldState,
                        enabled = enabled,
                        textStyle = TextStyle(fontSize = 15.sp, lineHeight = 23.sp, color = colors.primary),
                        cursorBrush = SolidColor(colors.primary),
                        lineLimits = TextFieldLineLimits.MultiLine(),
                        modifier =
                            Modifier
                                .weight(1f)
                                .fillMaxWidth()
                                .contentReceiver(receiveContentListener)
                                .padding(horizontal = 16.dp, vertical = 12.dp),
                        decorator = { innerTextField ->
                            Box(modifier = Modifier.fillMaxSize()) {
                                if (textFieldState.text.isEmpty()) {
                                    Text(text = placeholder, color = colors.composerPlaceholder, fontSize = 15.sp)
                                }
                                innerTextField()
                            }
                        },
                    )
                    ComposerAttachmentStrip(
                        fileNames = state.attachmentNames,
                        items = state.attachmentItems,
                        onRemoveAttachment = { id -> onPreviewAction(PreviewUiAction.RemoveAttachment(id)) },
                    )
                    HorizontalDivider(color = colors.border)
                    Row(
                        modifier =
                            Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 16.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        ComposerModelMenuChip(
                            modelLabel = modelLabel,
                            onClick = onOpenModelMenu,
                            enabled = enabled,
                            modifier = Modifier.defaultMinSize(minHeight = HarnessLayout.composerPlusSize),
                        )
                        Spacer(modifier = Modifier.weight(1f))
                        if (running && !stopOnly) {
                            ComposerSendButton(true, false, enabled, enabled) { onPreviewAction(PreviewUiAction.StopRun) }
                        }
                        ComposerSendButton(
                            running = stopOnly,
                            canSend = canSend,
                            canPressSend = canPressSend,
                            enabled = enabled,
                            onClick = { triggerSubmit(closeExpanded = true) },
                        )
                    }
                }
            }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(
                        min = HarnessLayout.composerMinInputHeight,
                        max = HarnessLayout.composerMaxInputHeight,
                    ),
        ) {
            BasicTextField(
                state = textFieldState,
                enabled = enabled,
                textStyle = TextStyle(fontSize = 14.sp, lineHeight = 22.sp, color = colors.primary),
                cursorBrush = SolidColor(colors.primary),
                lineLimits =
                    TextFieldLineLimits.MultiLine(
                        minHeightInLines = 1,
                        maxHeightInLines = HarnessLayout.composerInputMaxLines,
                    ),
                onTextLayout = { getResult ->
                    val count = getResult()?.lineCount ?: 1
                    if (count != measuredLineCount) {
                        measuredLineCount = count
                    }
                },
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .contentReceiver(receiveContentListener)
                        .padding(
                            start = 4.dp,
                            end = if (measuredLineCount >= 3 && enabled) 34.dp else 4.dp,
                            top = 10.dp,
                            bottom = 6.dp,
                        ),
                decorator = { innerTextField ->
                    Box {
                        if (textFieldState.text.isEmpty()) {
                            Text(text = placeholder, color = colors.composerPlaceholder, fontSize = 14.sp)
                        }
                        innerTextField()
                    }
                },
            )
            if (measuredLineCount >= 3 && enabled) {
                Box(
                    modifier =
                        Modifier
                            .align(Alignment.TopEnd)
                            .padding(top = 4.dp)
                            .size(28.dp)
                            .clip(CircleShape)
                            .background(colors.subtle.copy(alpha = 0.9f))
                            .clickable { expandedEditorOpen = true },
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        imageVector = Icons.Rounded.OpenInFull,
                        contentDescription = "展开输入框",
                        tint = colors.secondary,
                        modifier = Modifier.size(14.dp),
                    )
                }
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            HarnessIconButton(
                icon = Icons.Rounded.Add,
                contentDescription = "添加附件与 Skill",
                onClick = onOpenAttachments,
                touchSize = HarnessLayout.composerPlusSize,
                shape = HarnessIconButtonShape.Control,
            )
            Row(
                modifier = Modifier.weight(1f),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ComposerModelMenuChip(
                    modelLabel = modelLabel,
                    onClick = onOpenModelMenu,
                    enabled = enabled,
                    modifier = Modifier.defaultMinSize(minHeight = HarnessLayout.composerPlusSize),
                )
                if (running && !stopOnly) {
                    ComposerSendButton(true, false, enabled, enabled) { onPreviewAction(PreviewUiAction.StopRun) }
                }
                ComposerSendButton(
                    running = stopOnly,
                    canSend = canSend,
                    canPressSend = canPressSend,
                    enabled = enabled,
                    onClick = { triggerSubmit() },
                )
            }
        }
    }
}

@Composable
private fun ComposerSendButton(
    running: Boolean,
    canSend: Boolean,
    canPressSend: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val colors = LocalHarnessColors.current
    val sendInteractionSource = remember { MutableInteractionSource() }
    Box(
        modifier =
            Modifier
                .padding(start = 4.dp)
                .size(HarnessLayout.composerSendSize)
                .harnessPressOpacity(
                    enabled = canPressSend,
                    interactionSource = sendInteractionSource,
                )
                .clip(CircleShape)
                .background(
                    when {
                        !enabled -> colors.subtle
                        running -> colors.primary
                        canSend -> colors.primary
                        else -> colors.subtle
                    },
                )
                .clickable(
                    enabled = canPressSend,
                    interactionSource = sendInteractionSource,
                    indication = null,
                    onClick = onClick,
                ),
        contentAlignment = Alignment.Center,
    ) {
        if (running) {
            Icon(
                imageVector = Icons.Rounded.Stop,
                contentDescription = "停止当前任务",
                modifier = Modifier.size(16.dp),
                tint = colors.primaryForeground,
            )
        } else {
            Icon(
                imageVector = Icons.Rounded.ArrowUpward,
                contentDescription = "发送任务",
                modifier = Modifier.size(18.dp),
                tint = colors.primaryForeground,
            )
        }
    }
}
