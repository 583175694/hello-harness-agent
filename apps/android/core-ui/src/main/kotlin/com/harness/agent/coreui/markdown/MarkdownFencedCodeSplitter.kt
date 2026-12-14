package com.harness.agent.coreui.markdown

sealed interface MarkdownSegment {
    data class Prose(val markdown: String) : MarkdownSegment
    data class CodeBlock(val language: String?, val code: String) : MarkdownSegment
}

/**
 * 将 Markdown 按围栏代码块（``` 或 ~~~）拆分为交替的正文段与代码块段，
 * 以便代码块渲染独立的头部语言标签与复制按钮，同时保留 Markwon 对正文/表格的完整支持。
 */
fun splitMarkdownFencedCodeBlocks(markdown: String): List<MarkdownSegment> {
    if (markdown.isEmpty()) return emptyList()
    val lines = markdown.split("\n")
    val segments = mutableListOf<MarkdownSegment>()
    val proseLines = mutableListOf<String>()
    val codeLines = mutableListOf<String>()

    var inFence = false
    var fenceChar = '`'
    var fenceLength = 0
    var fenceLanguage: String? = null

    fun flushProse() {
        if (proseLines.isEmpty()) return
        val joined = proseLines.joinToString("\n").trim()
        proseLines.clear()
        if (joined.isNotEmpty()) {
            segments.add(MarkdownSegment.Prose(joined))
        }
    }

    for (line in lines) {
        val trimmedStart = line.trimStart()
        if (!inFence) {
            val fence = parseOpeningFence(trimmedStart)
            if (fence != null) {
                flushProse()
                inFence = true
                fenceChar = fence.first
                fenceLength = fence.second
                fenceLanguage = fence.third
                codeLines.clear()
            } else {
                proseLines.add(line)
            }
        } else if (isClosingFence(trimmedStart, fenceChar, fenceLength)) {
            segments.add(
                MarkdownSegment.CodeBlock(
                    language = fenceLanguage,
                    code = codeLines.joinToString("\n"),
                ),
            )
            codeLines.clear()
            fenceLanguage = null
            inFence = false
        } else {
            codeLines.add(line)
        }
    }

    if (inFence) {
        segments.add(
            MarkdownSegment.CodeBlock(
                language = fenceLanguage,
                code = codeLines.joinToString("\n"),
            ),
        )
    } else {
        flushProse()
    }

    return segments
}

private fun parseOpeningFence(trimmedStart: String): Triple<Char, Int, String?>? {
    if (trimmedStart.length < 3) return null
    val ch = trimmedStart[0]
    if (ch != '`' && ch != '~') return null
    var count = 0
    while (count < trimmedStart.length && trimmedStart[count] == ch) {
        count += 1
    }
    if (count < 3) return null
    val info = trimmedStart.substring(count).trim()
    if (ch == '`' && info.contains('`')) return null
    val language = info.takeIf { it.isNotEmpty() }?.split(Regex("\\s+"), limit = 2)?.firstOrNull()
    return Triple(ch, count, language)
}

private fun isClosingFence(trimmedStart: String, fenceChar: Char, minLength: Int): Boolean {
    if (trimmedStart.length < minLength || trimmedStart[0] != fenceChar) return false
    var count = 0
    while (count < trimmedStart.length && trimmedStart[count] == fenceChar) {
        count += 1
    }
    if (count < minLength) return false
    return trimmedStart.substring(count).isBlank()
}
