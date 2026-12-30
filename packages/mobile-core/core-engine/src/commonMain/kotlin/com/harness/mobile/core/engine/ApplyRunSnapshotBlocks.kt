package com.harness.mobile.core.engine

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive

internal object ApplyRunSnapshotBlocks {
    /** Aligns with TS [preferRicherAssistant] block count rule (R6). */
    fun preferRicherBlocks(
        current: List<JsonObject>,
        incoming: List<JsonObject>,
    ): List<JsonObject> {
        // A shorter snapshot may finish a tool, while a longer snapshot may omit its payload.
        if (current.isNotEmpty() && incoming.isNotEmpty() && current.size != incoming.size) {
            val primary = if (current.size > incoming.size) current else incoming
            val other = if (current.size > incoming.size) incoming else current
            val byId = other.associateBy { it["toolCallId"] }
            return primary.map { block ->
                val id = block["toolCallId"]
                val peer = byId[id]
                if (id == null || peer == null || block["type"]?.jsonPrimitive?.content != "tool_activity") block
                else if (primary === current) preferRicherBlock(block, peer) else preferRicherBlock(peer, block)
            }
        }
        return when {
            current.size > incoming.size -> current
            incoming.isEmpty() -> current
            current.isEmpty() -> incoming
            current.size == incoming.size -> mergeSameSize(current, incoming)
            else -> incoming
        }
    }

    private fun mergeSameSize(
        current: List<JsonObject>,
        incoming: List<JsonObject>,
    ): List<JsonObject> =
        incoming.indices.map { index ->
            preferRicherBlock(current[index], incoming[index])
        }

    private fun preferRicherBlock(
        current: JsonObject,
        incoming: JsonObject,
    ): JsonObject {
        val currentId = current["id"]?.jsonPrimitive?.content
        val incomingId = incoming["id"]?.jsonPrimitive?.content
        if (currentId != null && incomingId != null && currentId != incomingId) {
            return incoming
        }
        if (incoming["type"]?.jsonPrimitive?.content == "tool_activity" &&
            incoming["status"]?.jsonPrimitive?.content == "completed") {
            return JsonObject(current + incoming)
        }
        val currentContent = current["content"]?.jsonPrimitive?.content.orEmpty()
        val incomingContent = incoming["content"]?.jsonPrimitive?.content.orEmpty()
        return if (currentContent.length >= incomingContent.length) current else incoming
    }
}
