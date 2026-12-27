package com.harness.mobile.core.test

import com.harness.mobile.core.api.EngineConfig
import com.harness.mobile.core.engine.DefaultHarnessMobileEngine
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

class ComposerAttachmentRequestTest {
    @Test
    fun onlyVisibleFilesAreSentAndLateUploadsCannotRejoinADraft() = runBlocking {
        val requests = CopyOnWriteArrayList<List<String>>()
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        val workers = Executors.newCachedThreadPool()
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.executor = workers
        var uploads = 0
        server.createContext("/") { request ->
            val path = request.requestURI.path.substringAfterLast('/')
            val input = request.requestBody.readBytes()
            val body = when (path) {
                "public" -> """{"defaultModel":"m","models":[]}"""
                "runs" -> {
                    val ids = Json.parseToJsonElement(input.decodeToString()).jsonObject["attachmentIds"]
                    requests.add(ids?.jsonArray?.map { it.jsonPrimitive.content }.orEmpty())
                    // Stop at the HTTP boundary. Failed requests retain the draft for retry.
                    """{"status":400,"title":"test"}"""
                }
                "files", "f1", "f2", "f3" -> {
                    val id = if (path == "files") "f${++uploads}" else path
                    if (path == "f3") {
                        started.countDown()
                        release.await(10, TimeUnit.SECONDS)
                    }
                    """{"fileId":"$id","fileName":"draft.txt","mediaType":"text/plain","size":1,"status":"ready"}"""
                }
                else -> """{"session":{"id":"$path","title":"test","createdAt":"","updatedAt":"","messages":[]}}"""
            }.encodeToByteArray()
            request.responseHeaders.add("Content-Type", "application/json")
            request.sendResponseHeaders(if (path == "runs") 400 else 200, body.size.toLong())
            request.responseBody.use { it.write(body) }
        }
        server.start()
        try {
            val config = EngineConfig({ "http://127.0.0.1:${server.address.port}" }, { null })
            val engine = DefaultHarnessMobileEngine(config, this)
            suspend fun upload() = engine.uploadComposerAttachment("draft.txt", byteArrayOf(1), "text/plain")
            engine.refreshPublicConfig().getOrThrow()
            engine.selectSession("a")
            upload().getOrThrow()
            engine.submitComposer("omit", attachmentIds = emptyList())
            engine.selectSession("b")
            engine.selectSession("a")
            engine.submitComposer("returned", attachmentIds = emptyList())
            upload().getOrThrow()
            engine.submitComposer("selected", attachmentIds = listOf("f2"))
            engine.removeComposerAttachment("f2")
            assertTrue(engine.submitComposer("removed", attachmentIds = listOf("f2")).isFailure)
            val pending = async { upload() }
            assertTrue(withContext(Dispatchers.IO) { started.await(5, TimeUnit.SECONDS) })
            engine.selectSession("b")
            engine.selectSession("a")
            release.countDown()
            assertTrue(pending.await().isFailure)
            engine.submitComposer("late", attachmentIds = emptyList())
            assertEquals(listOf(emptyList(), emptyList(), listOf("f2"), emptyList()), requests.toList())
        } finally {
            release.countDown()
            coroutineContext.cancelChildren()
            server.stop(0)
            workers.shutdownNow()
        }
    }
}
