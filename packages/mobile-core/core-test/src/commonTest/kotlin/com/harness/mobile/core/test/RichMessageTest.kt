package com.harness.mobile.core.test

import com.harness.mobile.core.api.RunSnapshot
import com.harness.mobile.core.api.RunStreamEvent
import com.harness.mobile.core.engine.*
import kotlinx.serialization.json.*
import kotlin.test.*

class RichMessageTest {
    private fun obj(s: String) = Json.parseToJsonElement(s).jsonObject
    private val market = """{"stock":{"code":"600000.SH","points":[{"date":"20260101","open":9,"high":11,"low":8,"close":10},{"date":"20260102","close":9}]}}"""
    private val tool = obj("""{"type":"tool_activity","id":"b","toolCallId":"t","status":"completed","widgets":[{"id":"price","version":1,"title":"走势","type":"market.stock","data":$market}]}""")

    @Test fun slotsAreOrderedAndDeduplicated() {
        val parts = RichMessageProjector.project("前文\n[[slot:price]]\n后文\n[[chart:price]]", listOf(tool), false)
        assertEquals(listOf("前文", "", "后文"), parts.map { it.text })
        assertEquals(11.0, parts[1].points.first().high)
        assertEquals("t", parts[1].toolCallId)
        assertEquals("示例\n~~~\n[[slot:price]]\n~~~", RichMessageProjector.project("示例\n~~~\n[[slot:price]]\n~~~\n[[sl", listOf(tool), true).single().text)
    }

    @Test fun legacyAndInvalidWidgetsDegradeWithoutBreakingText() {
        val legacy = obj("""{"type":"tool_activity","status":"completed","market":$market}""")
        assertEquals(2, RichMessageProjector.project("[[chart:stock]]", listOf(legacy), false).single().points.size)
        val other = obj("""{"type":"tool_activity","status":"completed","widgets":[{"id":"x","type":"unknown","version":3,"title":"未知","data":{"a":1},"fallback":{"text":"摘要"}}]}""")
        assertEquals("摘要", RichMessageProjector.project("", listOf(other), false).single().text)
        assertTrue(RichMessageProjector.project("普通正文", listOf(obj("""{"status":"failed","type":"tool_activity","market":$market}""")), false).isEmpty())
    }

    @Test fun liveAndRecoveredToolResultsAgree() {
        val reducer = RunLiveReducer()
        val state = LiveRunState("s","r","u","a","问")
        val started = reducer.applyEvent(state, RunStreamEvent(seq = 1, sessionId = "s", runId = "r", type = "tool.started", payload = obj("""{"toolCallId":"t","blockId":"b","toolName":"quote"}"""))).state
        val live = reducer.applyEvent(started, RunStreamEvent(seq = 2, sessionId = "s", runId = "r", type = "tool.completed", payload = buildJsonObject { put("toolCallId", "t"); put("result", tool) })).state
        val restored = reducer.applySnapshot(started, RunSnapshot("r","s","completed","a", blocks = listOf(tool)))
        val cards = reducer.toConversation(live.copy(deliveryStatus = "completed")).last().richParts
        assertEquals(2, cards.single().points.size)
        assertEquals(cards, reducer.toConversation(restored).last().richParts)
    }

    @Test fun persistedToolBlocksKeepTextAndSeries() {
        val message = com.harness.mobile.core.api.PersistedMessage("a", "s", "assistant", "text", "说明",
            metadata = buildJsonObject { put("blocks", JsonArray(listOf(tool))) }, createdAt = "")
        val parts = SessionSnapshotProjector.conversationFromMessages(listOf(message)).single().richParts
        assertEquals("说明", parts.first().text)
        assertEquals(2, parts.last().points.size)
    }

    @Test fun chartMetricsDoNotUseRankAsPriceChange() {
        val block = obj("""{"type":"tool_activity","status":"completed","market":{"rankings":{"losers":{"rows":[[1,"600000.SH",12,-4.3,17,3]]}}}}""")
        val chart = RichMessageProjector.project("", listOf(block), false).single()
        assertEquals(-4.3, chart.points.single().value)
        assertTrue(chart.bars)
    }

    @Test fun businessBarsKeepLabelsUnitsAndRejectPartialData() {
        fun render(values: String) = RichMessageProjector.project("[[slot:sales]]", listOf(
            obj("""{"type":"tool_activity","status":"completed","widgets":[{"id":"sales","type":"bi.bar","title":"销售","version":1,"fallback":{"text":"缺失"},"data":{"categories":["甲","乙"],"values":$values,"unit":"元"}}]}""")
        ), false).single()
        val card = render("[2,-3]")
        assertTrue(card.bars)
        assertEquals("销售（元）", card.title)
        assertEquals("乙", card.points.last().label)
        assertEquals(-3.0, card.points.last().value)
        assertEquals("缺失", render("[2]").text)
    }

    @Test fun nestedToolWithoutStartSurvivesLongerSnapshot() {
        val reducer = RunLiveReducer()
        val event = RunStreamEvent(1, "s", "r", "tool.completed",
            buildJsonObject { put("toolCallId", "t"); put("blockId","b"); put("result",tool) })
        val initial = LiveRunState("s","r","u","a","问")
        val live = reducer.applyEvent(initial, event).state
        val blocks = listOf(JsonObject(tool - "widgets"), obj("""{"id":"x","type":"text","phase":"final","content":"[[slot:price]]"}"""))
        val restored = reducer.applySnapshot(live, RunSnapshot("r","s","completed","a", blocks = blocks))
        assertEquals(2, reducer.toConversation(restored).last().richParts.single().points.size)
    }
}
