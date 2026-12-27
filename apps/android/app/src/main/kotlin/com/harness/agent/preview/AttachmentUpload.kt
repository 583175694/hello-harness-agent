package com.harness.agent.preview

import java.io.ByteArrayOutputStream
import java.io.InputStream
import kotlinx.coroutines.CancellationException

/** Providers may omit SIZE or under-report it. Read at most one extra byte. */
internal fun InputStream.readAttachmentBytes(limit: Int): ByteArray? {
    val output = ByteArrayOutputStream()
    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
    while (true) {
        val remaining = limit - output.size()
        val count = read(buffer, 0, minOf(buffer.size, remaining + 1))
        if (count < 0) return output.toByteArray()
        if (count > remaining) return null
        if (count == 0) throw java.io.IOException("文件读取中断")
        output.write(buffer, 0, count)
    }
}

internal suspend fun uploadSafely(
    onError: (String) -> Unit,
    upload: suspend () -> Unit,
) {
    try {
        upload()
    } catch (cancelled: CancellationException) {
        throw cancelled
    } catch (_: Exception) {
        onError("附件读取或上传失败，请检查文件和网络后重试")
    }
}
