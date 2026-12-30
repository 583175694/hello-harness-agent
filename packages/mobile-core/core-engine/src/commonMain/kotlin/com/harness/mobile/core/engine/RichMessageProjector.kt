package com.harness.mobile.core.engine

import com.harness.mobile.core.api.MobileChartPoint
import com.harness.mobile.core.api.MobileRichPart
import kotlinx.serialization.json.*

/** Preserve Markdown boundaries. Widget payloads are data, never executable markup. */
object RichMessageProjector {
    private fun JsonObject.str(key: String) = (get(key) as? JsonPrimitive)?.contentOrNull.orEmpty()
    private fun JsonObject.num(key: String) = (get(key) as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull?.takeIf { it.isFinite() }
    private fun JsonObject.rows(key: String) = (get(key) as? JsonArray).orEmpty().take(250).filterIsInstance<JsonObject>()
    private val supported = setOf("stock", "flow", "financials", "rankings", "overview", "index", "boards", "breadth", "industries", "turnover")
    private val token = Regex("""\[\[(?:slot|chart):([^\]]+)]]""")
    private val partial = Regex("""\[\[(?:slot|chart):[^\]]*]?$""")
    private val fence = Regex("""^ {0,3}(`{3,}|~{3,})(.*)$""")
    private data class Widget(val id: String, val placement: String, val priority: Int, val cards: List<MobileRichPart>)

    fun project(text: String, blocks: List<JsonObject>, streaming: Boolean): List<MobileRichPart> {
        val widgets = linkedMapOf<String, Widget>()
        for (block in blocks) {
            if (block.str("type") != "tool_activity" || block.str("status") != "completed") continue
            val tool = block.str("toolCallId")
            val entries = block.rows("widgets").take(20)
            if (entries.isNotEmpty()) {
                for (entry in entries) {
                    val id = entry.str("id")
                    if (id.isBlank() || id in widgets) continue
                    val fallback = entry["fallback"] as? JsonObject
                    val type = entry.str("type")
                    val title = entry.str("title").ifBlank { type.ifBlank { "工具结果" } }
                    val data = entry["data"]
                    val source = entry.rows("sources").firstOrNull()?.str("toolCallId") ?: tool
                    val rendered = when {
                        entry.num("version") != 1.0 || data !is JsonObject -> emptyList()
                        type == "bi.bar" -> bar(data, source, title)
                        type.startsWith("market.") && type.removePrefix("market.") in supported ->
                            charts(data, source, title).values.flatten()
                        else -> emptyList()
                    }
                    val cards = rendered.ifEmpty {
                        listOf(MobileRichPart(title = title, text = fallback?.str("text").orEmpty().ifBlank { "查看结果详情" },
                            detail = data?.toString()?.take(12000).orEmpty(), toolCallId = source))
                    }
                    widgets[id] = Widget(id, fallback?.str("placement").orEmpty(), fallback?.num("priority")?.toInt() ?: 100, cards)
                }
            } else {
                val legacy = block["market"] as? JsonObject ?: continue
                for ((id, cards) in charts(legacy, tool, "")) {
                    widgets[id] = Widget(id, "append", 100, cards)
                }
            }
        }
        if (widgets.isEmpty() && !text.contains("[[")) return emptyList()
        val parts = mutableListOf<MobileRichPart>()
        val used = mutableSetOf<String>()
        val buffer = mutableListOf<String>()
        fun flush() {
            val body = buffer.joinToString("\n").trimEnd()
            if (body.isNotBlank()) parts.add(MobileRichPart(text = body))
            buffer.clear()
        }
        var fenced = ""
        val lines = text.lines()
        for ((index, line) in lines.withIndex()) {
            val boundary = fence.matchEntire(line)
            if (boundary != null || fenced.isNotEmpty() || line.startsWith("    ") || line.startsWith("\t")) {
                if (boundary != null) {
                    val mark = boundary.groupValues[1]
                    if (fenced.isEmpty()) fenced = mark
                    else if (mark.startsWith(fenced) && boundary.groupValues[2].isBlank()) fenced = ""
                }
                buffer.add(line)
                continue
            }
            val trimmed = line.trim()
            val last = streaming && index == lines.lastIndex
            if (last && trimmed.isNotEmpty() && ("[[slot:".startsWith(trimmed) || "[[chart:".startsWith(trimmed))) break
            val id = token.matchEntire(trimmed)?.groupValues?.get(1)
            if (id != null) {
                val widget = widgets[id]
                if (!last && widget != null && used.add(id)) {
                    flush()
                    parts.addAll(widget.cards)
                }
            } else buffer.add(if ('`' in line) line else partial.replace(token.replace(line, ""), ""))
        }
        flush()
        if (!streaming) {
            val unused = widgets.values.filter { it.id !in used && it.placement != "none" }.sortedBy { it.priority }
            val append = unused.filter { it.placement != "append-if-empty" }
            val extra = if (append.isEmpty() && used.isEmpty()) unused.take(1) else append
            extra.forEach { parts.addAll(it.cards) }
        }
        // A marker-only delta must not fall back to displaying the raw token.
        return parts.ifEmpty { listOf(MobileRichPart()) }
    }

    private fun bar(data: JsonObject, tool: String, title: String): List<MobileRichPart> {
        val labels = data["categories"] as? JsonArray ?: return emptyList()
        val values = data["values"] as? JsonArray ?: return emptyList()
        if (labels.isEmpty() || labels.size != values.size || labels.size > 250) return emptyList()
        val points = labels.mapIndexed { i, item ->
            val label = (item as? JsonPrimitive)?.takeIf { it.isString && it.content.isNotBlank() } ?: return emptyList()
            val number = (values[i] as? JsonPrimitive)?.takeUnless { it.isString }?.doubleOrNull
                ?.takeIf { it.isFinite() } ?: return emptyList()
            MobileChartPoint(label.content, number)
        }
        val unit = data.str("unit")
        return listOf(MobileRichPart(title = if (unit.isBlank()) title else "$title（$unit）",
            points = points, bars = true, toolCallId = tool))
    }

    private fun charts(data: JsonObject, tool: String, title: String): Map<String, List<MobileRichPart>> {
        val result = linkedMapOf<String, MutableList<MobileRichPart>>()
        fun add(key: String, label: String, points: List<MobileChartPoint>, bars: Boolean = false) {
            if (points.isEmpty()) return
            result.getOrPut(key) { mutableListOf() }.add(MobileRichPart(
                title = listOf(title, label).filter { it.isNotBlank() }.distinct().joinToString(" · "),
                points = points, bars = bars, toolCallId = tool,
            ))
        }
        fun rows(items: List<JsonObject>, metric: String, name: String = "date") = items.mapNotNull { row ->
            val value = row.num(metric) ?: return@mapNotNull null
            val label = row.str(name).ifBlank { row.str("trade_date") }
            if (label.isBlank()) return@mapNotNull null
            val close = metric == "close"
            val open = if (close) row.num("open") else null
            val high = if (close) row.num("high") else null
            val low = if (close) row.num("low") else null
            val candle = open != null && high != null && low != null && high >= maxOf(value, open) && low <= minOf(value, open)
            MobileChartPoint(label, value, if (candle) open!! else value, if (candle) high!! else value, if (candle) low!! else value,
                row.entries.filter { it.key !in setOf(name,"trade_date",metric) && it.value is JsonPrimitive }
                    .joinToString("  ") { "${it.key} ${it.value}" }.take(360))
        }
        (data["stock"] as? JsonObject)?.let {
            add("stock", "${it.str("code")} 日 K", rows(it.rows("points"), "close"))
            add("stock", "成交量", rows(it.rows("points"), "vol"), true)
        }
        (data["flow"] as? JsonObject)?.let {
            add("flow", "净流入（亿元）", rows(it.rows("points"), "netYi"), true)
            add("flow", "累计净流入（亿元）", rows(it.rows("points"), "sumYi"))
        }
        data.rows("financials").forEach {
            val metric = it.str("metric")
            val label = mapOf("revenue" to "营收", "profit" to "利润", "cash" to "现金流", "debt" to "负债")[metric] ?: metric
            add("financials", label, rows(it.rows("points"), "value"), true)
            add("financials", "$label 同比（%）", rows(it.rows("points"), "yoy"))
        }
        data.rows("series").forEach {
            val code = it.str("code")
            add(code, code, rows(it.rows("points"), "close"))
        }
        add("turnover", "成交额（亿元）", rows(data.rows("turnover"), "totalYi"), true)
        (data["boards"] as? JsonObject)?.let { add("boards", "板块成交额", rows(it.rows("items"), "amount", "name"), true) }
        (data["industries"] as? JsonObject)?.let { add("industries", "行业涨跌幅（%）", rows(it.rows("groups"), "change", "name"), true) }
        val breadth = (data["fullBreadth"] ?: data["breadth"]) as? JsonObject
        if (breadth != null) {
            val buckets = rows(breadth.rows("buckets"), "count", "label")
            add("breadth", "涨跌分布（家）", buckets.ifEmpty {
                mapOf("up" to "涨", "flat" to "平", "down" to "跌").mapNotNull { (key, label) ->
                    breadth.num(key)?.let { MobileChartPoint(label, it) }
                }
            }, true)
        }
        val rankings = data["rankings"] as? JsonObject
        for ((key, name) in mapOf("turnover" to "成交榜", "gainers" to "涨幅榜", "losers" to "跌幅榜")) {
            val board = rankings?.get(key) as? JsonObject ?: continue
            val points = (board["rows"] as? JsonArray).orEmpty().take(50).filterIsInstance<JsonArray>().mapNotNull { row ->
                val code = (row.getOrNull(1) as? JsonPrimitive)?.contentOrNull ?: return@mapNotNull null
                val metric = if (key == "turnover") 4 else 3
                val value = (row.getOrNull(metric) as? JsonPrimitive)?.doubleOrNull?.takeIf { it.isFinite() } ?: return@mapNotNull null
                val detail = listOf("名次", "代码", "收盘", "涨跌幅(%)", "成交额(亿元)", "占比(%)")
                    .mapIndexed { i, field -> "$field ${(row.getOrNull(i) as? JsonPrimitive)?.contentOrNull ?: "—"}" }
                    .joinToString("  ")
                MobileChartPoint(code, value, detail = detail)
            }
            add("rankings", name + if (key == "turnover") "（亿元）" else "（%）", points, true)
        }
        return result
    }
}
