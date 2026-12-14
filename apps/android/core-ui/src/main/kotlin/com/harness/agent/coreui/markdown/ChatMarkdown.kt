package com.harness.agent.coreui.markdown

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.harness.agent.coreui.feedback.LocalAppToast
import com.harness.agent.coreui.tokens.LocalHarnessColors
import kotlinx.coroutines.delay

/** 对话气泡内 Markdown（用户 / 助手正文共用）。 */
@Composable
fun ChatMarkdown(
    markdown: String,
    modifier: Modifier = Modifier,
    compact: Boolean = false,
    followsProcessTimeline: Boolean = false,
    /** 思维链等场景：与流式 [androidx.compose.material3.Text] 脚注样式对齐（小号弱色），避免终态 Markwon 突然变大变深。 */
    timelineReasoningStyle: Boolean = false,
    /** 用户气泡等 compact 场景：限制 Markwon 量宽，避免 TextView 撑满一行。 */
    contentMaxWidth: Dp? = null,
    /** 用户发送气泡：更紧的行距（见 [com.harness.agent.coreui.tokens.HarnessLayout.chatMarkdownUserBubbleLeadingPx]）。 */
    userBubble: Boolean = false,
) {
    val segments =
        remember(markdown, compact, timelineReasoningStyle, userBubble) {
            if (!compact && !timelineReasoningStyle && !userBubble) {
                splitMarkdownFencedCodeBlocks(markdown)
            } else {
                emptyList()
            }
        }
    val hasCodeBlocks = segments.any { it is MarkdownSegment.CodeBlock }
    if (!hasCodeBlocks) {
        MarkwonChatMarkdown(
            markdown = markdown,
            modifier = modifier,
            compact = compact,
            followsProcessTimeline = followsProcessTimeline,
            timelineReasoningStyle = timelineReasoningStyle,
            contentMaxWidth = contentMaxWidth,
            userBubble = userBubble,
        )
        return
    }

    Column(
        modifier = modifier,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        segments.forEachIndexed { index, segment ->
            when (segment) {
                is MarkdownSegment.Prose ->
                    MarkwonChatMarkdown(
                        markdown = segment.markdown,
                        compact = compact,
                        followsProcessTimeline = followsProcessTimeline && index == 0,
                        timelineReasoningStyle = timelineReasoningStyle,
                        contentMaxWidth = contentMaxWidth,
                        userBubble = userBubble,
                    )
                is MarkdownSegment.CodeBlock ->
                    MarkdownCodeBlockCard(
                        language = segment.language,
                        code = segment.code,
                    )
            }
        }
    }
}

@Composable
private fun MarkdownCodeBlockCard(
    language: String?,
    code: String,
) {
    val colors = LocalHarnessColors.current
    val clipboard = LocalClipboardManager.current
    val toast = LocalAppToast.current
    var copied by remember { mutableStateOf(false) }

    LaunchedEffect(copied) {
        if (copied) {
            delay(1_400)
            copied = false
        }
    }

    val shape = RoundedCornerShape(8.dp)
    Column(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(colors.subtle)
                .border(1.dp, colors.border, shape),
    ) {
        Row(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 10.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (!language.isNullOrBlank()) {
                Text(
                    text = language,
                    color = colors.secondary,
                    fontSize = 11.sp,
                    fontFamily = FontFamily.Monospace,
                    maxLines = 1,
                )
            }
            Spacer(modifier = Modifier.weight(1f))
            val interactionSource = remember { MutableInteractionSource() }
            Row(
                modifier =
                    Modifier
                        .clip(RoundedCornerShape(4.dp))
                        .clickable(
                            interactionSource = interactionSource,
                            indication = null,
                        ) {
                            clipboard.setText(AnnotatedString(code))
                            copied = true
                            toast.show("已复制代码")
                        }
                        .padding(horizontal = 6.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Icon(
                    imageVector = if (copied) CodeCheckIcon else CodeCopyIcon,
                    contentDescription = "复制代码块",
                    tint = if (copied) colors.primary else colors.secondary,
                    modifier = Modifier.size(13.dp),
                )
                Text(
                    text = if (copied) "已复制" else "复制",
                    color = if (copied) colors.primary else colors.secondary,
                    fontSize = 11.sp,
                )
            }
        }
        HorizontalDivider(color = colors.border.copy(alpha = 0.6f))
        Box(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(10.dp),
        ) {
            SelectionContainer {
                Text(
                    text = code,
                    color = colors.primary,
                    fontSize = 12.sp,
                    lineHeight = 18.sp,
                    fontFamily = FontFamily.Monospace,
                )
            }
        }
    }
}

private val CodeCopyIcon: ImageVector by lazy {
    ImageVector.Builder(
        name = "CodeCopyIcon",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            stroke = SolidColor(Color.Black),
            strokeLineWidth = 2f,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        ) {
            moveTo(9f, 9f)
            horizontalLineTo(19f)
            arcTo(2f, 2f, 0f, false, true, 21f, 11f)
            verticalLineTo(19f)
            arcTo(2f, 2f, 0f, false, true, 19f, 21f)
            horizontalLineTo(9f)
            arcTo(2f, 2f, 0f, false, true, 7f, 19f)
            verticalLineTo(11f)
            arcTo(2f, 2f, 0f, false, true, 9f, 9f)
            close()
            moveTo(5f, 15f)
            horizontalLineTo(4f)
            arcTo(2f, 2f, 0f, false, true, 2f, 13f)
            verticalLineTo(4f)
            arcTo(2f, 2f, 0f, false, true, 4f, 2f)
            horizontalLineTo(13f)
            arcTo(2f, 2f, 0f, false, true, 15f, 4f)
            verticalLineTo(5f)
        }
    }.build()
}

private val CodeCheckIcon: ImageVector by lazy {
    ImageVector.Builder(
        name = "CodeCheckIcon",
        defaultWidth = 24.dp,
        defaultHeight = 24.dp,
        viewportWidth = 24f,
        viewportHeight = 24f,
    ).apply {
        path(
            stroke = SolidColor(Color.Black),
            strokeLineWidth = 2.2f,
            strokeLineCap = StrokeCap.Round,
            strokeLineJoin = StrokeJoin.Round,
        ) {
            moveTo(5f, 13f)
            lineTo(9f, 17f)
            lineTo(19f, 7f)
        }
    }.build()
}
