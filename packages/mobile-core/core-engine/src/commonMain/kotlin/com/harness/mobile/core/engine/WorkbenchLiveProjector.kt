package com.harness.mobile.core.engine

import com.harness.mobile.core.api.MobileWorkbenchActivityEvent
import com.harness.mobile.core.api.MobileWorkbenchSnapshot
import com.harness.mobile.core.api.MobileWorkbenchSource
import com.harness.mobile.core.api.MobileWorkbenchToolExecution
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * 与 Web `applyToolEvent` 对齐：在流式过程中将 `tool.started` / `tool.completed` / `tool.failed` / `tool.cancelled`
 * 增量投影为 [MobileWorkbenchSnapshot]，驱动工作台「实时跟随」实时刷新。
 */
internal object WorkbenchLiveProjector {
    fun applyToolEvent(
        current: MobileWorkbenchSnapshot?,
        runId: String,
        eventType: String,
        payload: JsonObject?,
    ): MobileWorkbenchSnapshot? {
        val body = payload ?: return current
        val toolCallId = body.string("toolCallId") ?: return current
        val base =
            current?.takeIf { it.runId == runId }
                ?: MobileWorkbenchSnapshot(
                    runId = runId,
                    initialView = "activity",
                    initialSheetIndex = 2,
                )

        if (eventType == "tool.started") {
            val toolName = body.string("toolName") ?: "tool"
            val input = body["input"]?.jsonObject
            val title = body.string("title") ?: toolTitle(toolName, input)
            val inputSummary = toolInputSummary(toolName, input)
            val bashOutput =
                if (toolName == "bash") {
                    extractBashTerminalOutput(body) ?: input?.string("command")
                } else {
                    null
                }
            val nextExec =
                MobileWorkbenchToolExecution(
                    id = toolCallId,
                    toolName = toolName,
                    title = title,
                    inputSummary = inputSummary,
                    outputSummary = null,
                    detail = "执行中",
                    status = "running",
                    elapsed = "进行中",
                    bashOutput = bashOutput,
                )
            val existingIndex = base.toolExecutions.indexOfFirst { it.id == toolCallId }
            val executions =
                if (existingIndex >= 0) {
                    base.toolExecutions.mapIndexed { idx, item -> if (idx == existingIndex) nextExec else item }
                } else {
                    base.toolExecutions + nextExec
                }
            return rebuildSnapshot(base, executions, base.sources)
        }

        val status =
            when (eventType) {
                "tool.completed" -> "completed"
                "tool.failed" -> "failed"
                "tool.cancelled" -> "cancelled"
                else -> return base
            }
        val durationMs = body.int("durationMs") ?: 0
        val elapsed = formatDuration(durationMs) ?: if (status == "completed") null else statusLabel(status)
        val detail = body.string("detail")
        val outputPreview = body.string("outputPreview")

        val updatedExecutions =
            base.toolExecutions.map { exec ->
                if (exec.id != toolCallId) {
                    exec
                } else {
                    val toolName = body.string("toolName") ?: exec.toolName
                    val bashOut =
                        if (toolName == "bash") {
                            extractBashTerminalOutput(body) ?: outputPreview ?: exec.bashOutput
                        } else {
                            exec.bashOutput
                        }
                    val outputSummary =
                        when (eventType) {
                            "tool.completed" ->
                                liveOutputSummary(toolName, body)
                                    ?: outputPreview
                                    ?: detail
                                    ?: "已完成"
                            else -> detail ?: outputPreview ?: statusLabel(status)
                        }
                    exec.copy(
                        status = status,
                        elapsed = elapsed,
                        detail = detail ?: statusLabel(status),
                        outputSummary = outputSummary,
                        bashOutput = bashOut,
                    )
                }
            }

        val updatedSources =
            if (eventType == "tool.completed") {
                mergeLiveSources(
                    existing = base.sources,
                    toolCallId = toolCallId,
                    toolName = body.string("toolName") ?: updatedExecutions.firstOrNull { it.id == toolCallId }?.toolName.orEmpty(),
                    payload = body,
                )
            } else {
                base.sources
            }

        return rebuildSnapshot(base, updatedExecutions, updatedSources)
    }

    fun fromBlocks(
        runId: String,
        blocks: List<JsonObject>,
    ): MobileWorkbenchSnapshot? {
        val executions =
            blocks.mapNotNull { block ->
                if (block.string("type") != AssistantBlockTypes.TOOL) return@mapNotNull null
                val toolCallId = block.string("toolCallId") ?: block.string("id") ?: return@mapNotNull null
                val toolName = block.string("toolName") ?: "tool"
                val status = block.string("status") ?: "completed"
                val summary = block.string("summary").orEmpty()
                val durationMs = block.int("durationMs") ?: 0
                MobileWorkbenchToolExecution(
                    id = toolCallId,
                    toolName = toolName,
                    title = block.string("title") ?: toolName,
                    inputSummary = summary,
                    outputSummary = summary.takeIf { status != "running" && it.isNotBlank() },
                    detail = if (status == "running") "执行中" else statusLabel(status),
                    status = status,
                    elapsed = if (status == "running") "进行中" else formatDuration(durationMs),
                    bashOutput = if (toolName == "bash") extractBashTerminalOutput(block) ?: summary.takeIf { it.isNotBlank() } else null,
                )
            }
        if (executions.isEmpty()) return null
        return rebuildSnapshot(
            base = MobileWorkbenchSnapshot(runId = runId, initialView = "activity", initialSheetIndex = 2),
            executions = executions,
            sources = emptyList(),
        )
    }

    private fun rebuildSnapshot(
        base: MobileWorkbenchSnapshot,
        executions: List<MobileWorkbenchToolExecution>,
        sources: List<MobileWorkbenchSource>,
    ): MobileWorkbenchSnapshot {
        val linkedIndexes = WorkbenchDetailProjector.linkSourcesToTools(executions, sources)
        val linkedExecutions =
            executions.mapIndexed { index, exec ->
                exec.copy(linkedSourceIndexes = linkedIndexes.getOrElse(index) { emptyList() })
            }
        val timeline =
            linkedExecutions.map { exec ->
                MobileWorkbenchActivityEvent(
                    id = exec.id,
                    kind = "tool",
                    title = exec.title,
                    status = exec.status,
                    highlighted = exec.status == "running",
                )
            }
        val count = linkedExecutions.size + if (sources.isNotEmpty()) 1 else 0
        return base.copy(
            initialView = "activity",
            workbenchCount = count.coerceAtLeast(if (linkedExecutions.isNotEmpty()) 1 else 0),
            activityTimeline = timeline,
            toolExecutions = linkedExecutions,
            sources = sources,
            bashSnippet = linkedExecutions.firstOrNull { it.toolName == "bash" }?.bashOutput ?: base.bashSnippet,
        )
    }

    private fun mergeLiveSources(
        existing: List<MobileWorkbenchSource>,
        toolCallId: String,
        toolName: String,
        payload: JsonObject,
    ): List<MobileWorkbenchSource> {
        val resultObj = payload["result"]?.jsonObject ?: return existing
        val results = resultObj["results"]?.jsonArray ?: return existing
        val next = existing.toMutableList()
        when (toolName) {
            "web_search" -> {
                for (item in results) {
                    val obj = item as? JsonObject ?: continue
                    val url = obj.string("url") ?: continue
                    val title = obj.string("title") ?: url
                    val snippet = obj.string("snippet") ?: ""
                    val idx = next.indexOfFirst { it.url == url }
                    if (idx >= 0) {
                        val prior = next[idx]
                        next[idx] = prior.copy(toolCallIds = (prior.toolCallIds + toolCallId).distinct())
                    } else {
                        next += MobileWorkbenchSource(
                            title = title,
                            url = url,
                            snippet = snippet,
                            toolCallIds = listOf(toolCallId),
                        )
                    }
                }
            }
            "web_fetch" -> {
                for (item in results) {
                    val obj = item as? JsonObject ?: continue
                    if (obj.string("status") != "succeeded") continue
                    val passages = obj["passages"]?.jsonArray ?: continue
                    val firstPassage = passages.firstOrNull()?.jsonObject ?: continue
                    val finalUrl = obj.string("finalUrl") ?: obj.string("requestedUrl") ?: continue
                    val title = obj.string("title") ?: finalUrl
                    val bodyText = firstPassage.string("text") ?: continue
                    val heading = firstPassage.string("heading")
                    val idx = next.indexOfFirst { it.url == finalUrl }
                    if (idx >= 0) {
                        val prior = next[idx]
                        next[idx] =
                            prior.copy(
                                title = title,
                                snippet = bodyText,
                                passageHeading = heading ?: prior.passageHeading,
                                passageBody = bodyText,
                                toolCallIds = (prior.toolCallIds + toolCallId).distinct(),
                            )
                    } else {
                        next += MobileWorkbenchSource(
                            title = title,
                            url = finalUrl,
                            snippet = bodyText,
                            passageHeading = heading,
                            passageBody = bodyText,
                            toolCallIds = listOf(toolCallId),
                        )
                    }
                }
            }
        }
        return next
    }

    private fun liveOutputSummary(
        toolName: String,
        payload: JsonObject,
    ): String? {
        val resultObj = payload["result"]?.jsonObject ?: return null
        return when (toolName) {
            "web_search" -> {
                val count = resultObj["results"]?.jsonArray?.size ?: return null
                "找到 $count 条搜索线索"
            }
            "web_fetch" -> {
                val items = resultObj["results"]?.jsonArray ?: return null
                val ok = items.count { (it as? JsonObject)?.string("status") == "succeeded" }
                "成功读取 $ok / ${items.size} 个网页"
            }
            "search_file" -> {
                val count = resultObj["matches"]?.jsonArray?.size ?: return null
                "匹配 $count 处结果"
            }
            "read_file_lines" -> {
                val count = resultObj["lines"]?.jsonArray?.size ?: return null
                "已读取 $count 行"
            }
            "create_file" -> {
                val fileName = resultObj["file"]?.jsonObject?.string("fileName") ?: return null
                "已生成文件 $fileName"
            }
            "create_report" -> {
                val title = resultObj["report"]?.jsonObject?.string("title") ?: return null
                "已生成报告 $title"
            }
            "ppt_export" -> {
                val fileName = resultObj["file"]?.jsonObject?.string("fileName") ?: return null
                "已导出 $fileName"
            }
            else -> null
        }
    }

    private fun extractBashTerminalOutput(payload: JsonObject): String? {
        val tv = payload["terminalView"]?.jsonObject ?: return null
        return tv.string("output")
            ?: tv.string("stdout")
            ?: tv.string("command")
    }

    private fun toolTitle(
        toolName: String,
        input: JsonObject?,
    ): String =
        when (toolName) {
            "web_search" -> "网页检索"
            "web_fetch" -> input?.string("title") ?: input?.string("url") ?: "读取网页"
            "bash" -> "终端"
            "read_file", "read_file_lines", "search_file" -> input?.string("fileName") ?: "文件"
            "create_report" -> "生成报告"
            else -> toolName
        }

    private fun toolInputSummary(
        toolName: String,
        input: JsonObject?,
    ): String =
        when (toolName) {
            "web_search" -> input?.string("query") ?: ""
            "bash" -> input?.string("command") ?: ""
            "web_fetch" -> input?.string("url") ?: input?.string("title") ?: ""
            "read_file", "read_file_lines", "search_file" ->
                input?.string("fileName") ?: input?.string("query") ?: ""
            else -> input?.string("message") ?: input?.toString().orEmpty()
        }

    private fun statusLabel(status: String): String? =
        when (status) {
            "failed" -> "执行失败"
            "cancelled" -> "已取消"
            "completed" -> "已完成"
            else -> null
        }

    private fun formatDuration(durationMs: Int): String? {
        if (durationMs <= 0) return null
        return if (durationMs < 1000) {
            "$durationMs 毫秒"
        } else {
            val tenths = (durationMs + 50) / 100
            "${tenths / 10}.${tenths % 10} 秒"
        }
    }

    private fun JsonObject.string(key: String): String? =
        this[key]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }

    private fun JsonObject.int(key: String): Int? = this[key]?.jsonPrimitive?.intOrNull
}
