package com.harness.agent.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ThumbDownOffAlt
import androidx.compose.material.icons.rounded.ThumbUpOffAlt
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.geometry.Offset
import androidx.compose.foundation.Canvas
import com.harness.mobile.core.api.MobileRichPart
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.layout.ContentScale
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.harness.agent.coreui.feedback.LocalAppToast
import com.harness.agent.media.HarnessAuthedAsyncImage
import com.harness.agent.coreui.markdown.ChatMarkdown
import com.harness.agent.coreui.markdown.StreamingChatMarkdown
import com.harness.agent.coreui.primitives.AppText
import com.harness.agent.coreui.primitives.AppTextStyle
import com.harness.agent.coreui.tokens.HarnessLayout
import com.harness.agent.coreui.tokens.LocalHarnessColors
import com.harness.agent.model.ArtifactItem
import com.harness.agent.model.ConversationItem
import com.harness.agent.model.toReaderTarget
import com.harness.agent.model.UserAttachmentItem

internal fun isPersistedReply(id: String) =
    id.isNotBlank() && !id.startsWith("live:") && !id.startsWith("create-failure:")

internal fun canRegenerateReply(id: String, latest: String?, submitting: Boolean) =
    !submitting && id == latest && isPersistedReply(id)

@Composable
fun ConversationTurnRow(
    onReply: ((String, String) -> Unit)? = null,
    canRegenerate: Boolean = false,
    richParts: List<MobileRichPart> = emptyList(),
    item: ConversationItem,
    modifier: Modifier = Modifier,
    onOpenWorkbenchStep: ((toolCallId: String) -> Unit)? = null,
    onOpenArtifact: ((ArtifactItem) -> Unit)? = null,
    onOpenUserAttachment: ((UserAttachmentItem) -> Unit)? = null,
    previewReduceMotion: Boolean = false,
) {
    when (item) {
        is ConversationItem.User ->
            UserMessageBubble(
                text = item.content,
                attachments = item.attachments,
                onOpenAttachment = onOpenUserAttachment,
                modifier = modifier,
            )
        is ConversationItem.Assistant ->
            AssistantMessageBubble(
                item = item,
                modifier = modifier,
                onReply = onReply,
                canRegenerate = canRegenerate,
                richParts = richParts,
                onOpenWorkbenchStep = onOpenWorkbenchStep,
                onOpenArtifact = onOpenArtifact,
                previewReduceMotion = previewReduceMotion,
            )
    }
}

@Composable
fun UserMessageBubble(
    text: String,
    attachments: List<UserAttachmentItem> = emptyList(),
    onOpenAttachment: ((UserAttachmentItem) -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val colors = LocalHarnessColors.current
    BoxWithConstraints(
        modifier =
            modifier
                .fillMaxWidth()
                .padding(vertical = HarnessLayout.chatTurnVerticalPadding),
    ) {
        val maxBubbleWidth = maxWidth * 0.82f
        Column(
            modifier =
                Modifier
                    .align(Alignment.CenterEnd)
                    .widthIn(max = maxBubbleWidth)
                    .wrapContentWidth(Alignment.End),
            horizontalAlignment = Alignment.End,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (attachments.isNotEmpty()) {
                UserAttachmentStack(
                    attachments = attachments,
                    onOpenAttachment = onOpenAttachment,
                )
            }
            if (text.isNotBlank()) {
                val bubbleShape = RoundedCornerShape(HarnessLayout.bubbleRadius)
                Box(
                    modifier =
                        Modifier
                            .wrapContentWidth(Alignment.End)
                            .background(colors.userBubble, bubbleShape)
                            .border(0.5.dp, colors.composerBorder, bubbleShape)
                            .padding(
                                horizontal = HarnessLayout.chatBubblePaddingHorizontal,
                                vertical = HarnessLayout.chatBubblePaddingVertical,
                            ),
                ) {
                    ChatMarkdown(
                        markdown = text,
                        compact = true,
                        userBubble = true,
                        contentMaxWidth = maxBubbleWidth,
                        modifier = Modifier.wrapContentWidth(Alignment.Start),
                    )
                }
            }
        }
    }
}

@Composable
private fun UserAttachmentStack(
    attachments: List<UserAttachmentItem>,
    onOpenAttachment: ((UserAttachmentItem) -> Unit)? = null,
) {
    val colors = LocalHarnessColors.current
    val images = attachments.filter { it.isImage() && (!it.previewUrl.isNullOrBlank() || it.fileId.isNotBlank()) }
    val files = attachments.filterNot { it.isImage() && (!it.previewUrl.isNullOrBlank() || it.fileId.isNotBlank()) }
    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (images.isNotEmpty()) {
            Row(
                modifier = Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                images.forEach { attachment ->
                    val canOpen = onOpenAttachment != null && attachment.fileId.isNotBlank()
                    val cardShape = RoundedCornerShape(12.dp)
                    Box(
                        modifier =
                            Modifier
                                .height(112.dp)
                                .width(112.dp)
                                .clip(cardShape)
                                .background(colors.subtle, cardShape)
                                .border(1.dp, colors.composerBorder, cardShape)
                                .then(
                                    if (canOpen) {
                                        Modifier.clickable { onOpenAttachment?.invoke(attachment) }
                                    } else {
                                        Modifier
                                    },
                                ),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (!attachment.previewUrl.isNullOrBlank() || attachment.fileId.isNotBlank()) {
                            HarnessAuthedAsyncImage(
                                fileId = attachment.fileId,
                                serverPreviewUrl = attachment.previewUrl,
                                localPreviewUri = null,
                                contentDescription = attachment.fileName,
                                modifier =
                                    Modifier
                                        .fillMaxSize()
                                        .clip(cardShape),
                                contentScale = ContentScale.Crop,
                            )
                        } else {
                            androidx.compose.material3.Text(
                                text = attachment.fileName,
                                color = colors.muted,
                                fontSize = 11.sp,
                                maxLines = 2,
                                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                                modifier = Modifier.padding(8.dp),
                            )
                        }
                    }
                }
            }
        }
        files.forEach { attachment ->
            UserAttachmentFileChip(
                fileName = attachment.fileName,
                onClick =
                    if (onOpenAttachment != null && attachment.fileId.isNotBlank()) {
                        { onOpenAttachment(attachment) }
                    } else {
                        null
                    },
            )
        }
    }
}

@Composable
private fun UserAttachmentFileChip(
    fileName: String,
    onClick: (() -> Unit)? = null,
) {
    val colors = LocalHarnessColors.current
    val chipShape = RoundedCornerShape(HarnessLayout.controlRadius)
    Row(
        modifier =
            Modifier
                .clip(chipShape)
                .background(colors.subtle, chipShape)
                .border(1.dp, colors.composerBorder, chipShape)
                .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier)
                .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        androidx.compose.material3.Text(
            text = fileName,
            color = colors.primary,
            fontSize = 13.sp,
            maxLines = 1,
            overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
        )
    }
}

private fun UserAttachmentItem.isImage(): Boolean =
    fileKind == "image" || mediaType.startsWith("image/", ignoreCase = true)

@Composable
fun AssistantMessageBubble(
    onReply: ((String, String) -> Unit)? = null,
    canRegenerate: Boolean = false,
    richParts: List<MobileRichPart> = emptyList(),
    item: ConversationItem.Assistant,
    modifier: Modifier = Modifier,
    onOpenWorkbenchStep: ((toolCallId: String) -> Unit)? = null,
    onOpenArtifact: ((ArtifactItem) -> Unit)? = null,
    previewReduceMotion: Boolean = false,
) {
    val hasProcess = item.process.isNotEmpty()
    val followsProcess = hasProcess
    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .padding(vertical = HarnessLayout.chatTurnVerticalPadding),
        verticalArrangement = Arrangement.spacedBy(HarnessLayout.chatAssistantSectionGap),
    ) {
        val runInProgress = item.pending || item.deliveryStatus == "streaming"
        if (hasProcess || runInProgress) {
            AssistantProcessTimeline(
                blocks = item.process,
                running = runInProgress,
                finalOutputVisible = item.assistantFinalOutputVisible(),
                onOpenWorkbench = onOpenWorkbenchStep,
                previewReduceMotion = previewReduceMotion,
            )
        }
        when {
            richParts.isNotEmpty() -> richParts.forEach { part ->
                when {
                    part.title.isNotEmpty() -> ResultCard(part, onOpenWorkbenchStep)
                    part.text.isBlank() -> Unit
                    runInProgress -> StreamingChatMarkdown(markdown = part.text, modifier = Modifier.fillMaxWidth(), followsProcessTimeline = followsProcess)
                    else -> ChatMarkdown(markdown = part.text, modifier = Modifier.fillMaxWidth(), followsProcessTimeline = followsProcess)
                }
            }
            runInProgress -> {
                val hasVisibleProcess =
                    item.process.any {
                        when (it) {
                            is com.harness.agent.model.ProcessBlock.Reasoning -> it.content.isNotBlank()
                            is com.harness.agent.model.ProcessBlock.ToolActivity -> true
                            is com.harness.agent.model.ProcessBlock.Text -> it.content.isNotBlank()
                        }
                    }
                val pending = item.pendingText?.takeIf { it.isNotBlank() }
                val final = item.finalText?.takeIf { it.isNotBlank() }
                val hasVisibleOutput = pending != null || final != null
                if (hasVisibleOutput) {
                    AssistantDeliveryColumn(
                        extraTop = if (hasProcess) HarnessLayout.chatAssistantDeliveryExtraTop else 0.dp,
                    ) {
                        pending?.let { body ->
                            StreamingChatMarkdown(
                                markdown = body,
                                modifier = Modifier.fillMaxWidth(),
                                followsProcessTimeline = followsProcess && final == null,
                            )
                        }
                        final?.let { body ->
                            StreamingChatMarkdown(
                                markdown = body,
                                modifier = Modifier.fillMaxWidth(),
                                followsProcessTimeline = followsProcess && pending == null,
                            )
                        }
                    }
                }
                val timelineShowsThinkingPlaceholder =
                    runInProgress && item.process.isEmpty()
                if (!hasVisibleProcess && !hasVisibleOutput && !timelineShowsThinkingPlaceholder) {
                    AppText(text = "正在思考", style = AppTextStyle.Body)
                }
            }
            else ->
                AssistantDeliveryColumn(
                    extraTop = if (hasProcess) HarnessLayout.chatAssistantDeliveryExtraTop else 0.dp,
                ) {
                    ChatMarkdown(
                        markdown = item.assistantBodyMarkdown(),
                        modifier = Modifier.fillMaxWidth(),
                        followsProcessTimeline = followsProcess,
                    )
                }
        }
        if (item.artifacts.isNotEmpty()) {
            AssistantArtifactCards(item.artifacts, onOpenArtifact)
        }
        val copyBody = if (richParts.isEmpty()) item.assistantBodyMarkdown()
            else richParts.joinToString("\n") { it.text.ifBlank { it.title } }
        if (!runInProgress && (copyBody.isNotBlank() || canRegenerate)) {
            val clipboard = LocalClipboardManager.current
            val toast = LocalAppToast.current
            val colors = LocalHarnessColors.current
            val copyInteraction = androidx.compose.runtime.remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
            val likeInteraction = androidx.compose.runtime.remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
            val dislikeInteraction = androidx.compose.runtime.remember { androidx.compose.foundation.interaction.MutableInteractionSource() }
            Row(
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (copyBody.isNotBlank()) Icon(
                    imageVector = RoundedCopyIcon,
                    contentDescription = "复制回复",
                    modifier =
                        Modifier
                            .clickable(
                                interactionSource = copyInteraction,
                                indication = null,
                            ) {
                                clipboard.setText(AnnotatedString(copyBody))
                                toast.show("已复制到剪贴板")
                            }
                            .padding(4.dp)
                            .size(17.dp),
                    tint = colors.muted,
                )
                if (onReply != null) {
                    Icon(
                        imageVector = Icons.Rounded.ThumbUpOffAlt,
                        contentDescription = "点赞",
                        modifier =
                            Modifier
                                .clickable(
                                    interactionSource = likeInteraction,
                                    indication = null,
                                ) { onReply(item.id, "up") }
                                .padding(4.dp)
                                .size(17.dp),
                        tint = colors.muted,
                    )
                    Icon(
                        imageVector = Icons.Rounded.ThumbDownOffAlt,
                        contentDescription = "点踩",
                        modifier =
                            Modifier
                                .clickable(
                                    interactionSource = dislikeInteraction,
                                    indication = null,
                                ) { onReply(item.id, "down") }
                                .padding(4.dp)
                                .size(17.dp),
                        tint = colors.muted,
                    )
                    Text("撤销反馈", modifier = Modifier.clickable { onReply(item.id, "clear") }.padding(4.dp), color = colors.muted)
                    if (canRegenerate) {
                        Text(if (item.deliveryStatus == "failed") "重试" else "重新生成",
                            modifier = Modifier.clickable { onReply(item.id, "regenerate") }.padding(4.dp), color = colors.muted)
                    }
                }
            }
        }
    }
}

private val RoundedCopyIcon: ImageVector by lazy {
    ImageVector.Builder(
        name = "RoundedCopyIcon",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            fill = null,
            stroke = SolidColor(Color.Black),
            strokeLineWidth = 1.9f,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        ) {
            // Front rounded square
            moveTo(6.5f, 8.5f)
            lineTo(13.5f, 8.5f)
            quadTo(16f, 8.5f, 16f, 11f)
            lineTo(16f, 18f)
            quadTo(16f, 20.5f, 13.5f, 20.5f)
            lineTo(6.5f, 20.5f)
            quadTo(4f, 20.5f, 4f, 18f)
            lineTo(4f, 11f)
            quadTo(4f, 8.5f, 6.5f, 8.5f)
            close()
            // Back overlapping rounded square
            moveTo(9f, 6.5f)
            verticalLineTo(6f)
            quadTo(9f, 3.5f, 11.5f, 3.5f)
            lineTo(17.5f, 3.5f)
            quadTo(20f, 3.5f, 20f, 6f)
            lineTo(20f, 12f)
            quadTo(20f, 14.5f, 17.5f, 14.5f)
            horizontalLineTo(18f)
        }
    }.build()
}

@Composable
private fun AssistantArtifactCards(
    artifacts: List<ArtifactItem>,
    onOpenArtifact: ((ArtifactItem) -> Unit)?,
) {
    val colors = LocalHarnessColors.current
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        artifacts.forEach { artifact ->
            Row(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(HarnessLayout.panelRadius))
                        .background(colors.surface, RoundedCornerShape(HarnessLayout.panelRadius))
                        .border(1.dp, colors.composerBorder, RoundedCornerShape(HarnessLayout.panelRadius))
                        .clickable(enabled = onOpenArtifact != null) { onOpenArtifact?.invoke(artifact) }
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                AppText(
                    text = artifact.fileKind.uppercase().take(4).ifBlank { "FILE" },
                    style = AppTextStyle.Link,
                )
                Column(modifier = Modifier.weight(1f)) {
                    AppText(
                        text = artifact.fileName,
                        style = AppTextStyle.Body,
                    )
                    AppText(
                        text = listOfNotNull(
                            artifact.fileKind,
                            artifact.versionNumber?.let { "v$it" },
                            artifact.status,
                            if (artifact.isCurrent == true) "当前版本" else null,
                        ).joinToString(" · "),
                        style = AppTextStyle.Muted,
                    )
                }
                AppText("打开", style = AppTextStyle.Link)
            }
        }
    }
}

@Composable
private fun AssistantDeliveryColumn(
    extraTop: Dp,
    content: @Composable () -> Unit,
) {
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .then(if (extraTop > 0.dp) Modifier.padding(top = extraTop) else Modifier),
        verticalArrangement = Arrangement.spacedBy(HarnessLayout.chatAssistantSectionGap),
    ) {
        content()
    }
}

internal fun ConversationItem.Assistant.assistantBodyMarkdown(): String =
    markdownContent?.takeIf { it.isNotBlank() } ?: summary.orEmpty()

internal fun ConversationItem.Assistant.assistantFinalOutputVisible(): Boolean =
    pendingText?.isNotBlank() == true ||
        finalText?.isNotBlank() == true ||
        assistantBodyMarkdown().isNotBlank()

internal fun chartFraction(value: Double, low: Double, high: Double): Float =
    if (high <= low || !(high - low).isFinite()) 0.5f else ((value - low) / (high - low)).coerceIn(0.0, 1.0).toFloat()

@Composable
private fun ResultCard(part: MobileRichPart, onTool: ((String) -> Unit)?) {
    val colors = LocalHarnessColors.current
    val rows = part.points
    var expanded by remember(part) { mutableStateOf(false) }
    var selection by remember(part) { mutableStateOf(rows.lastIndex) }
    Column(Modifier.fillMaxWidth().border(1.dp, colors.muted.copy(alpha = .26f), RoundedCornerShape(14.dp)).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(part.title, fontSize = 15.sp)
        if (part.text.isNotBlank()) Text(part.text, color = colors.muted)
        if (rows.isNotEmpty()) {
            val low = rows.minOf { it.low }.let { if (part.bars) minOf(0.0, it) else it }
            val high = rows.maxOf { it.high }.let { if (part.bars) maxOf(0.0, it) else it }
            val point = rows[selection]
            val candle = rows.any { it.high != it.low }
            val blue = Color(0xff4285d4)
            Text("${point.label}   ${point.value}", fontSize = 16.sp, color = blue)
            Canvas(Modifier.fillMaxWidth().height(130.dp)) {
                val step = size.width / rows.size
                fun x(i: Int) = (i + .5f) * step
                fun y(v: Double) = size.height * (1f - chartFraction(v, low, high))
                val muted = colors.muted.copy(alpha = .25f)
                val base = if (part.bars) y(0.0) else size.height
                drawLine(muted, Offset(0f, base), Offset(size.width, base))
                rows.forEachIndexed { i, p ->
                    val color = if (p.value >= (if (part.bars) 0.0 else p.open)) Color(0xffda514a) else Color(0xff159777)
                    val width = (.66f * step).coerceIn(1f, 22.dp.toPx())
                    if (part.bars || candle) {
                        if (candle) drawLine(color, Offset(x(i), y(p.high)), Offset(x(i), y(p.low)), 1.dp.toPx())
                        val start = if (part.bars) base else y(p.open)
                        drawLine(color, Offset(x(i), start), Offset(x(i), if (start == y(p.value)) start + 1f else y(p.value)), width)
                    } else if (i > 0) {
                        drawLine(blue, Offset(x(i-1), y(rows[i-1].value)), Offset(x(i), y(p.value)), 2.dp.toPx())
                    }
                }
                drawLine(muted, Offset(x(selection), 0f), Offset(x(selection), size.height), 1.dp.toPx())
                drawCircle(blue, 4.dp.toPx(), Offset(x(selection), y(point.value)))
            }
            if (candle) Text("开 ${point.open}   高 ${point.high}   低 ${point.low}   收 ${point.value}", fontSize = 12.sp)
            if (rows.size > 1) {
                androidx.compose.material3.Slider(value = selection.toFloat(), valueRange = 0f..rows.lastIndex.toFloat(),
                    onValueChange = { selection = (it + .5f).toInt().coerceIn(rows.indices) })
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(rows.first().label, fontSize = 12.sp, color = colors.muted)
                    Text(rows.last().label, fontSize = 12.sp, color = colors.muted)
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
            if (rows.isNotEmpty() || part.detail.isNotBlank()) {
                Text(if (expanded) "收起明细" else "查看明细", Modifier.clickable { expanded = !expanded }.padding(vertical = 6.dp))
            }
            if (onTool != null && part.toolCallId.isNotEmpty()) {
                Text("查看来源", Modifier.clickable { onTool(part.toolCallId) }.padding(vertical = 6.dp))
            }
        }
        if (expanded) {
            androidx.compose.foundation.text.selection.SelectionContainer {
                Text(if (rows.isEmpty()) part.detail else rows.joinToString("\n") { "${it.label}   ${it.value}   ${it.detail}" }, fontSize = 13.sp)
            }
        }
    }
}
