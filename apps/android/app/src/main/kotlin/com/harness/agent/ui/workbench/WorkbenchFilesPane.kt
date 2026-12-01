package com.harness.agent.ui.workbench

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.harness.agent.coreui.primitives.AppText
import com.harness.agent.coreui.primitives.AppTextStyle
import com.harness.agent.coreui.tokens.HarnessLayout
import com.harness.agent.coreui.tokens.LocalHarnessColors
import com.harness.agent.model.WorkbenchArtifactVersion
import com.harness.agent.model.WorkbenchDeliverableFile
import com.harness.agent.model.WorkbenchState

/** 产物 Tab 只展示一条列表：优先 [WorkbenchState.deliverableFiles]，否则回退版本链。 */
internal fun resolveWorkbenchArtifactRows(state: WorkbenchState): List<WorkbenchDeliverableFile> {
    if (state.deliverableFiles.isNotEmpty()) return state.deliverableFiles
    val current =
        state.artifactVersions.firstOrNull { it.selected }
            ?: state.artifactVersions.lastOrNull()
    return state.artifactVersions.map { version ->
        version.toDeliverableFile(expectedCurrentId = current?.id)
    }
}

private fun WorkbenchArtifactVersion.toDeliverableFile(expectedCurrentId: String?): WorkbenchDeliverableFile {
    val name = logicalName?.takeIf { it.isNotBlank() } ?: label.substringBefore("·").trim()
    val versionLabel = versionNumber?.let { "v$it" }.orEmpty()
    val subtitle =
        buildList {
            if (versionLabel.isNotBlank()) add(versionLabel)
            if (selected) add("当前版本")
        }.joinToString(" · ")
    return WorkbenchDeliverableFile(
        id = id,
        fileName = name,
        subtitle = subtitle.ifBlank { label },
        artifactId = id,
        versionNumber = versionNumber,
        isCurrent = selected || id == expectedCurrentId,
    )
}

@Suppress("UNUSED_PARAMETER")
@Composable
internal fun WorkbenchFilesPane(
    files: List<WorkbenchDeliverableFile>,
    restorePrompt: String? = null,
    onPreview: (WorkbenchDeliverableFile) -> Unit,
    onDownload: (WorkbenchDeliverableFile) -> Unit,
    onBeginRevision: (artifactId: String) -> Unit = {},
    onRequestRestore: ((restoreArtifactId: String, expectedCurrentArtifactId: String) -> Unit)? = null,
    expectedCurrentArtifactId: String? = null,
    modifier: Modifier = Modifier,
) {
    if (files.isEmpty()) {
        WorkbenchTabEmptyState(
            title = "暂无文件",
            message = "运行完成后，报告与导出文件会显示在这里。",
            modifier = modifier,
        )
        return
    }

    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .fillMaxHeight()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        files.forEach { file ->
            WorkbenchDeliverableRow(
                file = file,
                onPreview = { onPreview(file) },
                onDownload = { onDownload(file) },
            )
        }
    }
}

@Composable
private fun WorkbenchDeliverableRow(
    file: WorkbenchDeliverableFile,
    onPreview: () -> Unit,
    onDownload: () -> Unit,
) {
    val colors = LocalHarnessColors.current
    val previewInteraction = remember { MutableInteractionSource() }
    val downloadInteraction = remember { MutableInteractionSource() }
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(HarnessLayout.panelRadius))
                .border(1.dp, colors.composerBorder, RoundedCornerShape(HarnessLayout.panelRadius))
                .background(colors.surface, RoundedCornerShape(HarnessLayout.panelRadius))
                .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Column(
            modifier =
                Modifier
                    .weight(1f)
                    .clickable(
                        interactionSource = previewInteraction,
                        indication = null,
                        onClick = onPreview,
                    ),
        ) {
            AppText(text = file.fileName, style = AppTextStyle.Body)
            if (file.subtitle.isNotBlank()) {
                AppText(text = file.subtitle, style = AppTextStyle.Muted, modifier = Modifier.padding(top = 2.dp))
            }
        }
        Text(
            text = "下载",
            color = colors.secondary,
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium,
            modifier =
                Modifier
                    .clip(CircleShape)
                    .background(colors.subtle)
                    .clickable(
                        interactionSource = downloadInteraction,
                        indication = null,
                        onClick = onDownload,
                    )
                    .padding(horizontal = 10.dp, vertical = 5.dp),
        )
        Icon(
            imageVector = Icons.Rounded.Visibility,
            contentDescription = "预览 ${file.fileName}",
            tint = colors.primary,
            modifier =
                Modifier
                    .size(28.dp)
                    .clickable(
                        interactionSource = previewInteraction,
                        indication = null,
                        onClick = onPreview,
                    )
                    .padding(4.dp),
        )
    }
}
