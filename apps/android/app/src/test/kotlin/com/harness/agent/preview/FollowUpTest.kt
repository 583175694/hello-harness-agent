package com.harness.agent.preview

import com.harness.agent.ui.reader.readerUrl
import com.harness.agent.model.ReaderTarget
import com.harness.agent.model.ComposerAttachmentItem
import com.harness.agent.model.ComposerState
import com.harness.agent.model.canSubmitText
import org.junit.Assert.*
import org.junit.Test

class FollowUpTest {
    @Test fun chartHandlesFlatAndNegativeSeries() {
        assertEquals(0.5f, com.harness.agent.ui.chat.chartFraction(3.0, 3.0, 3.0))
        assertEquals(0.25f, com.harness.agent.ui.chat.chartFraction(-2.0, -4.0, 4.0))
    }

    @Test fun previewAllowsSlideFragmentsButNotOtherDocuments() {
        val url = "https://example.test/api/agent/artifacts/a/preview"
        assertEquals(url, ReaderTarget(artifactId = "a", fileId = "f", fileName = "slides.html").readerUrl("https://example.test"))
        assertNull(ReaderTarget(fileId = "../bad", fileName = "slides.html").readerUrl("https://example.test"))
        assertTrue(com.harness.agent.ui.reader.isHtmlFile("slides.HTM"))
        assertTrue(com.harness.agent.ui.reader.allowsReaderNavigation(url, "$url#slide-2"))
        assertFalse(com.harness.agent.ui.reader.allowsReaderNavigation(url, "$url/other"))
        assertFalse(com.harness.agent.ui.reader.allowsReaderNavigation(url, "https://other.test"))
    }

    @Test fun expiryRequiresConfirmationForTheSameLogin() {
        assertFalse(shouldExpireSession(503, "a", "a"))
        assertFalse(shouldExpireSession(401, "b", "a"))
        assertTrue(shouldExpireSession(401, "a", "a"))
        assertFalse(com.harness.agent.ui.chat.isPersistedReply("create-failure:s:assistant"))
    }

    @Test fun regenerateOnlyLatestPersistedIdleReply() {
        assertTrue(com.harness.agent.ui.chat.canRegenerateReply("a", "a", false))
        assertFalse(com.harness.agent.ui.chat.canRegenerateReply("b", "a", false))
        assertFalse(com.harness.agent.ui.chat.canRegenerateReply("a", "a", true))
        assertFalse(com.harness.agent.ui.chat.canRegenerateReply("live:r", "live:r", false))
    }

    @Test fun backgroundSuppressesReconnectAndInvalidatesQueuedNetworkCallbacks() {
        val lifecycle = RecoveryLifecycle()
        val old = lifecycle.activeEpoch
        assertNotNull(old)
        lifecycle.background()
        assertNull(lifecycle.activeEpoch)
        lifecycle.foreground()
        assertNotNull(lifecycle.activeEpoch)
        assertNotEquals(old, lifecycle.activeEpoch)
    }

    @Test fun retryMustReachReadyBeforeSending() {
        val item = ComposerAttachmentItem("local", "a", "text/plain", "failed")
        fun canSend(status: String) =
            ComposerState(attachmentItems = listOf(item.copy(status = status))).canSubmitText("发送")
        assertFalse(canSend("failed"))
        assertFalse(canSend("processing"))
        assertTrue(canSend("ready"))
    }

    @Test fun steerIsTextOnlyAndCannotRaceInitialSubmit() {
        val state = ComposerState(composerTextMode = "steer", submitting = true)
        assertTrue(state.canSubmitText("追加"))
        assertFalse(state.canSubmitText(" "))
        assertFalse(state.copy(selectedSkills = listOf("ppt")).canSubmitText("追加"))
        assertFalse(state.copy(composerTextMode = "new-run").canSubmitText("重复"))
    }
}
