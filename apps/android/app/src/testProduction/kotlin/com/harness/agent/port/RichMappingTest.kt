package com.harness.agent.port

import com.harness.mobile.core.api.*
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class RichMappingTest {
    @Test fun widgetsStayOnTheirOwnMessageAcrossReplay() {
        val parts = listOf(
            MobileRichPart(text = "前文"),
            MobileRichPart(title = "指数走势", points = listOf(MobileChartPoint("今天", 11.0)), toolCallId = "t"),
            MobileRichPart(text = "后文"),
        )
        for (status in listOf("streaming", "completed")) {
            val lines = listOf(
                MobileConversationLine("u", "user", "问"),
                MobileConversationLine("a", "assistant", "答", deliveryStatus = status, richParts = parts),
            )
            val snapshot = MobileActiveSessionSnapshot("s", "标题", false, emptyList(), lines)
            val ui = CoreSessionMapper.merge(snapshot, ConnectionState.Idle)
            assertEquals(mapOf("a" to parts), ui.richReplies)
            assertTrue(CoreSessionMapper.merge(null, ConnectionState.Idle).richReplies.isEmpty())
        }
    }
}
