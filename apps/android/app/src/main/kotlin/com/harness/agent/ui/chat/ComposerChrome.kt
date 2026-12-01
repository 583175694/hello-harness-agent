package com.harness.agent.ui.chat

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import com.harness.agent.coreui.motion.harnessPressOpacity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.ArrowDropDown
import androidx.compose.material.icons.rounded.AttachFile
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.Image
import androidx.compose.material.icons.rounded.Tag
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.layout
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import com.harness.agent.coreui.primitives.AppSheet
import com.harness.agent.coreui.primitives.AppText
import com.harness.agent.coreui.primitives.AppTextStyle
import com.harness.agent.coreui.primitives.Spinner
import com.harness.agent.coreui.tokens.HarnessLayout
import com.harness.agent.coreui.tokens.LocalHarnessColors
import com.harness.agent.model.ComposerSkillOption
import com.harness.agent.model.PREVIEW_COMPOSER_SKILLS
import com.harness.agent.model.PlanFixture
import com.harness.agent.model.PlanStepFixture

/** Plan 悬浮在锚点上方，不参与 Column 测量高度（对齐 design-tokens / Web `absolute bottom-full`）。 */
fun Modifier.floatAboveAnchor(
    gap: Dp = 10.dp,
    zIndex: Float = 1f,
): Modifier =
    this
        .zIndex(zIndex)
        .layout { measurable, constraints ->
            val placeable = measurable.measure(constraints)
            val gapPx = gap.roundToPx()
            layout(constraints.maxWidth, 0) {
                val x = ((constraints.maxWidth - placeable.width) / 2).coerceAtLeast(0)
                placeable.placeRelative(x, -placeable.height - gapPx)
            }
        }

@Composable
fun PlanFloatingCard(
    plan: PlanFixture,
    modifier: Modifier = Modifier,
    lockCollapsed: Boolean = false,
) {
    val colors = LocalHarnessColors.current
    val steps = plan.steps
    if (steps.isEmpty() || steps.all { it.status == "completed" }) {
        return
    }
    var expanded by rememberSaveable(plan.steps.size, plan.initialExpanded) {
        mutableStateOf(plan.initialExpanded)
    }
    val activeIndex =
        steps.indexOfFirst { it.status == "in_progress" }.takeIf { it >= 0 }
            ?: steps.indexOfLast { it.status == "completed" }.coerceAtLeast(0)
    val stepNumber = (activeIndex + 1).coerceAtMost(steps.size)

    Column(
        modifier =
            modifier
                .fillMaxWidth()
                .padding(horizontal = HarnessLayout.planOverlayHorizontalInset),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        AnimatedVisibility(
            visible = expanded && !lockCollapsed,
            enter = fadeIn(),
            exit = fadeOut(),
        ) {
            Column(
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .widthIn(max = 360.dp)
                        .padding(bottom = 8.dp)
                        .heightIn(max = 280.dp)
                        .clip(RoundedCornerShape(HarnessLayout.panelRadius))
                        .border(1.dp, colors.composerBorder, RoundedCornerShape(HarnessLayout.panelRadius))
                        .background(colors.surface)
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 14.dp, vertical = 12.dp),
            ) {
                    plan.explanation?.let {
                        AppText(
                            text = it,
                            style = AppTextStyle.Muted,
                            modifier = Modifier.padding(bottom = 8.dp),
                        )
                    }
                    steps.forEach { step -> PlanStepRow(step) }
                }
            }
        Row(
            modifier =
                Modifier
                    .defaultMinSize(minHeight = 38.dp)
                    .clip(CircleShape)
                    .border(1.dp, colors.composerBorder, CircleShape)
                    .background(colors.surface)
                    .clickable(enabled = !lockCollapsed) { expanded = !expanded }
                    .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Spinner(modifier = Modifier.size(14.dp))
            AppText(
                text = "第 $stepNumber / ${steps.size} 步",
                style = AppTextStyle.Body,
            )
        }
    }
}

@Composable
private fun PlanStepRow(step: PlanStepFixture) {
    val colors = LocalHarnessColors.current
    val textStyle =
        when (step.status) {
            "completed" -> AppTextStyle.Muted
            "in_progress" -> AppTextStyle.Body
            else -> AppTextStyle.Caption
        }
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(modifier = Modifier.padding(top = 2.dp).size(16.dp), contentAlignment = Alignment.Center) {
            when (step.status) {
                "completed" ->
                    Icon(
                        imageVector = Icons.Rounded.Check,
                        contentDescription = null,
                        modifier = Modifier.size(14.dp),
                        tint = colors.muted,
                    )
                "in_progress" -> Spinner(modifier = Modifier.size(14.dp))
                else ->
                    Box(
                        modifier =
                            Modifier
                                .size(10.dp)
                                .border(1.dp, colors.muted, CircleShape),
                    )
            }
        }
        AppText(text = step.step, style = textStyle, modifier = Modifier.weight(1f))
    }
}

@Composable
fun ComposerModelMenuChip(
    modelLabel: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    val colors = LocalHarnessColors.current
    val interactionSource = androidx.compose.runtime.remember { MutableInteractionSource() }
    Row(
        modifier =
            modifier
                .defaultMinSize(minHeight = HarnessLayout.composerPlusSize)
                .harnessPressOpacity(enabled = enabled, interactionSource = interactionSource)
                .clip(RoundedCornerShape(HarnessLayout.controlRadius))
                .semantics { role = Role.Button }
                .clickable(
                    enabled = enabled,
                    onClick = onClick,
                    interactionSource = interactionSource,
                    indication = null,
                )
                .padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        AppText(
            text = modelLabel,
            style = AppTextStyle.Caption,
            maxLines = 1,
            overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f, fill = false),
        )
        Icon(
            imageVector = Icons.Rounded.ArrowDropDown,
            contentDescription = null,
            modifier = Modifier.size(14.dp),
            tint = colors.muted,
        )
    }
}

@Composable
fun ComposerAuxiliarySheets(
    modelOpen: Boolean,
    onModelOpenChange: (Boolean) -> Unit,
    skillOpen: Boolean,
    onSkillOpenChange: (Boolean) -> Unit,
    attachmentOpen: Boolean,
    onAttachmentOpenChange: (Boolean) -> Unit,
    selectedModelId: String,
    reasoningEffort: String,
    onModelIdChange: (String) -> Unit,
    onReasoningChange: (String) -> Unit,
    onSkillPicked: (String) -> Unit = {},
    onAttachmentPicked: (String) -> Unit = {},
    useCoreAttachments: Boolean = false,
    onPickImageAttachment: () -> Unit = {},
    onPickDocumentAttachment: () -> Unit = {},
    modelCatalog: List<com.harness.agent.model.ComposerModelOption> =
        com.harness.agent.model.PREVIEW_COMPOSER_MODELS,
    skillPickerNames: List<String> = emptyList(),
    skillPickerItems: List<ComposerSkillOption> = emptyList(),
    selectedSkills: List<String> = emptyList(),
    previewReduceMotion: Boolean = false,
) {
    AppSheet(
        visible = attachmentOpen,
        onDismiss = { onAttachmentOpenChange(false) },
        title = "",
        actionLabel = null,
        previewReduceMotion = previewReduceMotion,
        contentMinHeight = 220.dp,
        contentBottomPadding = 24.dp,
    ) {
        ComposerSheetActionRow(
            label = "照片与图片",
            icon = Icons.Rounded.Image,
            onClick = {
                if (useCoreAttachments) {
                    onPickImageAttachment()
                } else {
                    onAttachmentPicked("preview-photo.jpg")
                }
                onAttachmentOpenChange(false)
            },
        )
        ComposerSheetActionRow(
            label = "文件",
            icon = Icons.Rounded.AttachFile,
            onClick = {
                if (useCoreAttachments) {
                    onPickDocumentAttachment()
                } else {
                    onAttachmentPicked("document-preview.pdf")
                }
                onAttachmentOpenChange(false)
            },
        )
        ComposerSheetActionRow(
            label = "Skill",
            icon = Icons.Rounded.Tag,
            onClick = {
                onAttachmentOpenChange(false)
                onSkillOpenChange(true)
            },
        )
    }

    AppSheet(
        visible = modelOpen,
        onDismiss = { onModelOpenChange(false) },
        title = "",
        actionLabel = null,
        previewReduceMotion = previewReduceMotion,
        contentMinHeight = 320.dp,
        contentBottomPadding = 32.dp,
    ) {
        ComposerModelMenuSheetContent(
            selectedModelId = selectedModelId,
            reasoningEffort = reasoningEffort,
            onModelIdChange = onModelIdChange,
            onReasoningChange = onReasoningChange,
            catalog = modelCatalog,
        )
    }

    AppSheet(
        visible = skillOpen,
        onDismiss = { onSkillOpenChange(false) },
        title = "选择 Skill",
        actionLabel = null,
        previewReduceMotion = previewReduceMotion,
        contentMinHeight = 260.dp,
        contentBottomPadding = 24.dp,
    ) {
        val skills =
            when {
                skillPickerItems.isNotEmpty() -> skillPickerItems
                skillPickerNames.isNotEmpty() -> skillPickerNames.map { ComposerSkillOption(name = it) }
                else -> PREVIEW_COMPOSER_SKILLS
            }
        SkillPickerSheetContent(
            skills = skills,
            selectedSkills = selectedSkills,
            onSkillToggle = onSkillPicked,
        )
    }
}

private const val MAX_COMPOSER_SKILLS = 6

@Composable
private fun SkillPickerSheetContent(
    skills: List<ComposerSkillOption>,
    selectedSkills: List<String>,
    onSkillToggle: (String) -> Unit,
) {
    val colors = LocalHarnessColors.current
    val atCapacity = selectedSkills.size >= MAX_COMPOSER_SKILLS
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            AppText(
                text = "点击可添加或取消关联（最多 $MAX_COMPOSER_SKILLS 个）",
                style = AppTextStyle.Caption,
            )
            AppText(
                text = "已选 ${selectedSkills.size}/$MAX_COMPOSER_SKILLS",
                style = AppTextStyle.Caption,
                tabularNums = true,
            )
        }
        Column(
            modifier =
                Modifier
                    .fillMaxWidth()
                    .heightIn(max = 360.dp)
                    .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            skills.forEach { skill ->
                val selected = skill.name in selectedSkills
                val enabled = selected || !atCapacity
                val itemShape = RoundedCornerShape(12.dp)
                Row(
                    modifier =
                        Modifier
                            .fillMaxWidth()
                            .clip(itemShape)
                            .background(if (selected) colors.subtle else colors.surface)
                            .border(
                                width = 1.dp,
                                color = if (selected) colors.primary.copy(alpha = 0.45f) else colors.composerBorder,
                                shape = itemShape,
                            )
                            .alpha(if (enabled) 1f else 0.48f)
                            .clickable(enabled = enabled) { onSkillToggle(skill.name) }
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(
                        modifier =
                            Modifier
                                .size(32.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (selected) colors.surface else colors.subtle),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Tag,
                            contentDescription = null,
                            modifier = Modifier.size(16.dp),
                            tint = if (selected) colors.primary else colors.secondary,
                        )
                    }
                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        androidx.compose.material3.Text(
                            text = "/${skill.name}",
                            color = colors.primary,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (skill.description.isNotBlank()) {
                            androidx.compose.material3.Text(
                                text = skill.description,
                                color = colors.muted,
                                fontSize = 12.sp,
                                lineHeight = 16.sp,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    if (selected) {
                        Icon(
                            imageVector = Icons.Rounded.Check,
                            contentDescription = "已选中",
                            modifier = Modifier.size(18.dp),
                            tint = colors.primary,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ComposerSheetActionRow(
    label: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    onClick: () -> Unit,
) {
    val colors = LocalHarnessColors.current
    Row(
        modifier =
            Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = 52.dp)
                .clickable(onClick = onClick)
                .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Icon(imageVector = icon, contentDescription = null, modifier = Modifier.size(20.dp), tint = colors.secondary)
        AppText(text = label, style = AppTextStyle.Body)
    }
}
