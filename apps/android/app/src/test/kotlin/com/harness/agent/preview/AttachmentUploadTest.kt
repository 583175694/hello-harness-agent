package com.harness.agent.preview

import java.io.ByteArrayInputStream
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AttachmentUploadTest {
    @Test
    fun acceptsExactLimitAndStopsAfterOneExtraByte() {
        val bytes = ByteArray(8193) { it.toByte() }
        assertArrayEquals(bytes, ByteArrayInputStream(bytes).readAttachmentBytes(bytes.size))
        val stream = ByteArrayInputStream(ByteArray(100000))
        assertNull(stream.readAttachmentBytes(8193))
        assertEquals(100000 - 8194, stream.available())
    }

    @Test
    fun failuresAreReportedAndRemainingFilesStillUpload() = runBlocking {
        val events = mutableListOf<String>()
        for (file in 1..4) {
            uploadSafely({ events.add("error") }) {
                when (file) {
                    1 -> throw IOException()
                    2 -> throw SecurityException()
                    3 -> error("switched")
                    else -> events.add("uploaded")
                }
            }
        }
        assertEquals(listOf("error", "error", "error", "uploaded"), events)
    }

    @Test(expected = CancellationException::class)
    fun cancellationIsNotAnUploadFailure() = runBlocking {
        uploadSafely({ error("unexpected toast") }) { throw CancellationException() }
    }
}
