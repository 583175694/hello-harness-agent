package com.harness.agent.ui.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ComposerDraftAndPasteHelpersTest {
    @Test
    fun `landing materialization preserves draft and clears landing slot`() {
        val result =
            ComposerDraftSessionTransition.resolve(
                oldKey = ComposerDraftSessionTransition.LANDING_SESSION_KEY,
                newKey = "session-123",
                currentDraft = "hello before image",
                draftsBySession = mapOf("existing-session" to "old draft"),
                pendingLandingMaterialization = true,
            )

        assertEquals("hello before image", result.draft)
        assertTrue(result.consumedMaterialization)
        assertNull(result.draftsBySession[ComposerDraftSessionTransition.LANDING_SESSION_KEY])
        assertEquals("old draft", result.draftsBySession["existing-session"])
    }

    @Test
    fun `explicit session switch saves and restores drafts`() {
        val step1 =
            ComposerDraftSessionTransition.resolve(
                oldKey = "session-a",
                newKey = "session-b",
                currentDraft = "draft a",
                draftsBySession = mapOf("session-b" to "draft b"),
                pendingLandingMaterialization = false,
            )
        assertEquals("draft b", step1.draft)
        assertEquals("draft a", step1.draftsBySession["session-a"])
        assertFalse(step1.consumedMaterialization)

        val step2 =
            ComposerDraftSessionTransition.resolve(
                oldKey = "session-b",
                newKey = ComposerDraftSessionTransition.LANDING_SESSION_KEY,
                currentDraft = step1.draft,
                draftsBySession = step1.draftsBySession,
                pendingLandingMaterialization = false,
            )
        assertEquals("", step2.draft)
    }

    @Test
    fun `exceedsLongPasteThreshold counts unicode code points`() {
        val atThreshold = "😀".repeat(ComposerPasteHelper.LONG_PASTE_THRESHOLD_CODE_POINTS)
        assertFalse(ComposerPasteHelper.exceedsLongPasteThreshold(atThreshold))

        val overThreshold = "$atThreshold!"
        assertTrue(ComposerPasteHelper.exceedsLongPasteThreshold(overThreshold))
    }

    @Test
    fun `nextPastedTextFileName deduplicates sequentially`() {
        assertEquals("pasted-text.txt", ComposerPasteHelper.nextPastedTextFileName(emptyList()))
        assertEquals("pasted-text-2.txt", ComposerPasteHelper.nextPastedTextFileName(listOf("pasted-text.txt")))
        assertEquals(
            "pasted-text-3.txt",
            ComposerPasteHelper.nextPastedTextFileName(listOf("pasted-text.txt", "pasted-text-2.txt")),
        )
    }
}
