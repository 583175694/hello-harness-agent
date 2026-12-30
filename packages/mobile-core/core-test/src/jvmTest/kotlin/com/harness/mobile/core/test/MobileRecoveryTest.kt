package com.harness.mobile.core.test

import com.harness.mobile.core.api.EngineConfig
import com.harness.mobile.core.engine.DefaultHarnessMobileEngine
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors
import kotlin.test.*
import kotlinx.coroutines.*

class MobileRecoveryTest {
    private class Backend {
        val requests = CopyOnWriteArrayList<String>()
        val calls = CopyOnWriteArrayList<String>()
        val cursors = CopyOnWriteArrayList<String>()
        @Volatile var done = false
        @Volatile var kind = "pending"
        @Volatile var fileStatus = "failed"
        @Volatile var uploadFails = false
        val history = """[{"id":"user","sessionId":"a","role":"user","kind":"text","content":"question","createdAt":""},{"id":"answer","sessionId":"a","role":"assistant","kind":"text","content":"old","createdAt":""}]"""
        val fields = """"id":"a","title":"test","createdAt":"","updatedAt":"""""
        val active = """"activeRun":{"runId":"r","assistantMessageId":"answer","status":"running"}"""
        val queued = """{"id":"q","kind":"follow_up","content":"more","status":"pending","sequence":1}"""

        fun respond(path: String): String {
            calls.add(path)
            return when (path) {
                "public" -> """{"defaultModel":"m","models":[]}"""
                "sessions" -> """{"sessions":[{$fields}]}"""
                "a" -> """{"session":{$fields,"messages":$history,"pendingUserInputs":[$queued]${if (done) "" else ",$active"}}}"""
                "pending-inputs" -> """{"kind":"$kind"}"""
                "regenerate", "runs" -> """{"runId":"new","sessionId":"a","userMessageId":"u","assistantMessageId":"a2","status":"running","eventsUrl":"/events"}"""
                "r", "new" -> """{"runId":"$path","sessionId":"a","assistantMessageId":"answer","status":"${if (done) "completed" else "running"}","lastEventSequence":7,"assistantContent":"reply"}"""
                "events" -> ": heartbeat\n\n"
                "files", "f", "retry" -> {
                    if (path == "retry") fileStatus = "ready"
                    """{"fileId":"f","fileName":"a.txt","size":2,"mediaType":"text/plain","status":"$fileStatus"}"""
                }
                else -> "{}"
            }
        }
    }

    private fun scenario(idle: Boolean = false, block: suspend Backend.(DefaultHarnessMobileEngine) -> Unit) = runBlocking {
        val backend = Backend().apply { done = idle }
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val workers = Executors.newCachedThreadPool()
        server.executor = workers
        server.createContext("/") { request ->
            val path = request.requestURI.path.substringAfterLast('/')
            backend.requests.add(request.requestMethod + " " + request.requestURI.path + " " + request.requestBody.readBytes().decodeToString())
            if (path == "events") backend.cursors.add(request.requestHeaders.getFirst("Last-Event-ID") ?: "missing")
            val body = if (request.requestMethod == "DELETE" && path == "f") {
                """{"deletedFileId":"f"}""".encodeToByteArray()
            } else backend.respond(path).encodeToByteArray()
            request.responseHeaders.add("Content-Type", if (path == "events") "text/event-stream" else "application/json")
            request.sendResponseHeaders(if (path == "files" && backend.uploadFails) 503 else 200, body.size.toLong())
            request.responseBody.use { it.write(body) }
        }
        server.start()
        val config = EngineConfig({ "http://127.0.0.1:${server.address.port}" }, { null })
        val engine = DefaultHarnessMobileEngine(config, this)
        try {
            engine.refreshPublicConfig().getOrThrow()
            engine.refreshSessionList().getOrThrow()
            engine.selectSession("a")
            withTimeout(8000) { backend.block(engine) }
        } finally {
            engine.onAppBackground()
            coroutineContext.cancelChildren()
            server.stop(0)
            workers.shutdownNow()
        }
    }

    @Test fun eofReplaysCursorAndBackgroundCompletionDoesNotResubscribe() = scenario { engine ->
        while (cursors.size < 2) delay(20)
        assertEquals(listOf("7", "7"), cursors.toList())
        engine.onAppBackground()
        done = true
        val before = calls.count { it == "r" }
        delay(1100)
        assertEquals(before, calls.count { it == "r" })
        engine.onAppForeground().getOrThrow()
        while (calls.count { it == "r" } == before || engine.activeSnapshot.value!!.drawerSessions.any { it.running }) delay(20)
        assertEquals(2, cursors.size)
        assertFalse("cancel" in calls)
    }

    @Test fun pendingAndTerminalRace() = scenario { engine ->
        engine.submitComposer("more").getOrThrow()
        assertEquals("q", engine.activeSnapshot.value!!.followUps.single().id)
        assertFalse("runs" in calls)
        kind = "run"
        engine.submitComposer("next").getOrThrow()
        assertEquals(1, calls.count { it == "runs" })
        assertEquals(2, calls.count { it == "pending-inputs" })
    }

    @Test fun retryUsesOriginalBytesOnlyUntilReceiptOfRemoteId() = scenario { engine ->
        uploadFails = true
        assertTrue(engine.uploadComposerAttachment("a.txt", byteArrayOf(1, 2), "text/plain", "local").isFailure)
        uploadFails = false
        assertTrue(engine.retryComposerAttachment("local").isFailure)
        assertTrue(engine.submitComposer("blocked").isFailure)
        assertEquals("f", engine.retryComposerAttachment("local").getOrThrow().fileId)
        assertEquals(2, calls.count { it == "files" })
        assertEquals(1, calls.count { it == "retry" })
        assertTrue(engine.retryComposerAttachment("local").isFailure)
    }

    @Test fun regenerationReplacesOnlyLastPairAndFeedbackUsesMessageId() = scenario(idle = true) { engine ->
        assertTrue(engine.replyAction("user", "up", null, null).isFailure)
        for (action in listOf("up", "down", "clear", "regenerate")) {
            engine.replyAction("answer", action, null, null).getOrThrow()
        }
        val path = "/api/agent/sessions/a/messages/answer"
        assertTrue(requests.any { it.startsWith("POST $path/feedback") && it.contains("\"down\"") })
        assertTrue(requests.any { it.startsWith("DELETE $path/feedback") })
        assertTrue(requests.single { it.startsWith("POST $path/regenerate") }.contains("idempotencyKey"))
        assertEquals(listOf("u", "a2"), engine.activeSnapshot.value!!.conversation.map { it.id })
        assertFalse("runs" in calls)
    }

    @Test fun removeOnlyDeletesOwnedDraftOnce() = scenario(idle = true) { engine ->
        fileStatus = "ready"
        engine.uploadComposerAttachment("a", byteArrayOf(1), "text/plain", "local").getOrThrow()
        engine.removeComposerAttachment("sent")
        repeat(2) { engine.removeComposerAttachment("f") }
        while (requests.none { it.startsWith("DELETE ") }) delay(20)
        assertEquals(listOf("DELETE /api/agent/files/f "), requests.filter { it.startsWith("DELETE ") })
    }

    @Test fun removeFailedDraftUsesRemoteId() = scenario(idle = true) { engine ->
        assertTrue(engine.uploadComposerAttachment("a", byteArrayOf(1), "text/plain", "local").isFailure)
        engine.removeComposerAttachment("local")
        while (requests.none { it.startsWith("DELETE ") }) delay(20)
        assertEquals("DELETE /api/agent/files/f ", requests.single { it.startsWith("DELETE ") })
    }

    @Test fun switchingAfterSuccessfulSubmitCannotDeleteSentFile() = scenario(idle = true) { engine ->
        fileStatus = "ready"
        engine.uploadComposerAttachment("a", byteArrayOf(1), "text/plain", "local").getOrThrow()
        engine.submitComposer("send", attachmentIds = listOf("f")).getOrThrow()
        assertTrue(requests.single { it.startsWith("POST /api/agent/sessions/a/runs ") }.contains("attachmentIds"))
        engine.removeComposerAttachment("f")
        engine.beginNewConversation()
        yield()
        assertFalse(requests.any { it.startsWith("DELETE ") })
    }
}
