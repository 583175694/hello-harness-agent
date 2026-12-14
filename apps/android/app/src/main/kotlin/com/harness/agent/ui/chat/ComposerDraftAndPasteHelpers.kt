package com.harness.agent.ui.chat

object ComposerDraftSessionTransition {
    const val LANDING_SESSION_KEY = "core-landing"

    data class TransitionResult(
        val draft: String,
        val draftsBySession: Map<String, String>,
        val consumedMaterialization: Boolean,
    )

    /**
     * 区分「新对话物化（core-landing -> 新建空会话）」与「主动切换会话」，
     * 避免先输入文字再上传图片/附件时误清空当前草稿。
     */
    fun resolve(
        oldKey: String?,
        newKey: String?,
        currentDraft: String,
        draftsBySession: Map<String, String>,
        pendingLandingMaterialization: Boolean,
    ): TransitionResult {
        val updated = draftsBySession.toMutableMap()
        if (oldKey == LANDING_SESSION_KEY &&
            !newKey.isNullOrEmpty() &&
            newKey != LANDING_SESSION_KEY &&
            pendingLandingMaterialization
        ) {
            updated.remove(LANDING_SESSION_KEY)
            return TransitionResult(
                draft = currentDraft,
                draftsBySession = updated,
                consumedMaterialization = true,
            )
        }
        if (!oldKey.isNullOrEmpty()) {
            if (currentDraft.isEmpty()) {
                updated.remove(oldKey)
            } else {
                updated[oldKey] = currentDraft
            }
        }
        val nextDraft = if (newKey.isNullOrEmpty()) "" else updated[newKey].orEmpty()
        return TransitionResult(
            draft = nextDraft,
            draftsBySession = updated,
            consumedMaterialization = false,
        )
    }
}

object ComposerPasteHelper {
    /** 与 Web 端 `AGENT_UI_BEHAVIOR.longPasteThresholdCodePoints` 对齐。 */
    const val LONG_PASTE_THRESHOLD_CODE_POINTS = 4_000

    fun exceedsLongPasteThreshold(text: String): Boolean =
        text.codePointCount(0, text.length) > LONG_PASTE_THRESHOLD_CODE_POINTS

    fun nextPastedTextFileName(existingNames: Collection<String>): String {
        val used = existingNames.toSet()
        if (!used.contains("pasted-text.txt")) return "pasted-text.txt"
        var index = 2
        while (true) {
            val candidate = "pasted-text-$index.txt"
            if (!used.contains(candidate)) return candidate
            index += 1
        }
    }
}
