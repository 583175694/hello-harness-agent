package com.harness.agent.coreui.markdown

import org.junit.Assert.assertEquals
import org.junit.Test

class MarkdownFencedCodeSplitterTest {
    @Test
    fun `splits prose and fenced code blocks`() {
        val md =
            """
            Intro paragraph

            ```kotlin
            fun hello() = println("world")
            ```

            Trailing text
            """.trimIndent()

        val segments = splitMarkdownFencedCodeBlocks(md)
        assertEquals(
            listOf(
                MarkdownSegment.Prose("Intro paragraph"),
                MarkdownSegment.CodeBlock("kotlin", "fun hello() = println(\"world\")"),
                MarkdownSegment.Prose("Trailing text"),
            ),
            segments,
        )
    }

    @Test
    fun `handles unclosed streaming code fence`() {
        val md =
            """
            Streaming:
            ```python
            print(1)
            """.trimIndent()

        val segments = splitMarkdownFencedCodeBlocks(md)
        assertEquals(
            listOf(
                MarkdownSegment.Prose("Streaming:"),
                MarkdownSegment.CodeBlock("python", "print(1)"),
            ),
            segments,
        )
    }
}
