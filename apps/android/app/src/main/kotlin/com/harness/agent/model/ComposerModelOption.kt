package com.harness.agent.model

/** Composer 模型菜单项（Preview 固定表或 Core public config 投影）。 */
data class ComposerModelOption(
    val id: String,
    val label: String,
    val reasoningOptions: List<String>,
)

val PREVIEW_COMPOSER_MODELS: List<ComposerModelOption> =
    listOf(
        ComposerModelOption("deepseek-chat", "DeepSeek Chat", listOf("off", "low", "high")),
        ComposerModelOption("deepseek-reasoner", "DeepSeek Reasoner", listOf("low", "high", "max")),
        ComposerModelOption("fast", "快速", listOf("off")),
    )

/** Composer Skill 抽屉选项（Preview 固定表或 `/api/skills` 投影）。 */
data class ComposerSkillOption(
    val name: String,
    val description: String = "",
    val source: String = "",
)

val PREVIEW_COMPOSER_SKILLS: List<ComposerSkillOption> =
    listOf(
        ComposerSkillOption("research", "多源检索与深度信息整理"),
        ComposerSkillOption("code-review", "审查代码变更与潜在风险"),
        ComposerSkillOption("summarize", "提炼长文与会议纪要要点"),
    )
