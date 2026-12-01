package com.harness.mobile.core.test

import com.harness.mobile.core.api.RunStreamEvent
import com.harness.mobile.core.engine.LiveRunState
import com.harness.mobile.core.engine.RunLiveReducer
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class WorkbenchLiveProjectorTest {
    private val reducer = RunLiveReducer()

    @Test
    fun toolStartedAndCompleted_projectIntoLiveWorkbenchWithScopedSources() {
        var state =
            LiveRunState(
                sessionId = "s1",
                runId = "run-1",
                userMessageId = "u1",
                assistantMessageId = "a1",
                userText = "查一下 Kotlin Multiplatform",
            )

        val started =
            RunStreamEvent(
                seq = 1,
                type = "tool.started",
                sessionId = "s1",
                runId = "run-1",
                payload =
                    buildJsonObject {
                        put("toolCallId", "tc-search")
                        put("toolName", "web_search")
                        put(
                            "input",
                            buildJsonObject {
                                put("query", "Kotlin Multiplatform")
                            },
                        )
                    },
            )
        state = reducer.applyEvent(state, started).state
        val wbRunning = state.workbench
        assertNotNull(wbRunning)
        assertEquals(1, wbRunning.toolExecutions.size)
        assertEquals("running", wbRunning.toolExecutions.first().status)
        assertEquals("进行中", wbRunning.toolExecutions.first().elapsed)

        val completed =
            RunStreamEvent(
                seq = 2,
                type = "tool.completed",
                sessionId = "s1",
                runId = "run-1",
                payload =
                    buildJsonObject {
                        put("toolCallId", "tc-search")
                        put("toolName", "web_search")
                        put("durationMs", 420)
                        put(
                            "result",
                            buildJsonObject {
                                put(
                                    "results",
                                    buildJsonArray {
                                        add(
                                            buildJsonObject {
                                                put("title", "Kotlin Docs")
                                                put("url", "https://kotlinlang.org")
                                                put("snippet", "Official KMP docs")
                                            },
                                        )
                                    },
                                )
                            },
                        )
                    },
            )
        state = reducer.applyEvent(state, completed).state
        val wbDone = state.workbench
        assertNotNull(wbDone)
        assertEquals("completed", wbDone.toolExecutions.first().status)
        assertEquals("420 毫秒", wbDone.toolExecutions.first().elapsed)
        assertEquals("找到 1 条搜索线索", wbDone.toolExecutions.first().outputSummary)
        assertEquals(1, wbDone.sources.size)
        assertEquals(listOf(0), wbDone.toolExecutions.first().linkedSourceIndexes)
        assertTrue(wbDone.sources.first().toolCallIds.contains("tc-search"))
    }
}
