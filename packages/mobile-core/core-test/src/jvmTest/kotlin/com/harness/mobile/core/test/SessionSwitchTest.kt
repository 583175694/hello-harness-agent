package com.harness.mobile.core.test

import com.harness.mobile.core.api.EngineConfig
import com.harness.mobile.core.engine.DefaultHarnessMobileEngine
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.async
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout

class SessionSwitchTest {
    @Test
    fun returningToAWaitingRunRestoresQuestionWithoutDuplicatingMessages() = runBlocking {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val workers = Executors.newCachedThreadPool()
        val release = CountDownLatch(1)
        server.executor = workers
        server.createContext("/") { request ->
            val body = when (request.requestURI.path.substringAfterLast('/')) {
                "events" -> {
                    request.sendResponseHeaders(200, 0)
                    release.await(8, TimeUnit.SECONDS)
                    request.close()
                    return@createContext
                }
                "r" -> """{"runId":"r","sessionId":"a","status":"waiting_for_user","assistantMessageId":"a2",
                    "activeInterrupt":{"interruptId":"i","kind":"clarification","status":"pending","payload":{"question":"城市？"}}}"""
                else -> """{"session":{"id":"a","title":"天气","createdAt":"","updatedAt":"",
                    "activeRun":{"runId":"r","assistantMessageId":"a2","status":"running"},
                    "messages":[
                      {"id":"u1","role":"user","sessionId":"a","kind":"text","content":"天气","createdAt":""},
                      {"id":"a1","role":"assistant","sessionId":"a","kind":"text","content":"晴天","createdAt":""},
                      {"id":"u2","role":"user","sessionId":"a","kind":"text","content":"天气","runId":"r","createdAt":""}
                    ]}}"""
            }.encodeToByteArray()
            request.responseHeaders.add("Content-Type", "application/json")
            request.sendResponseHeaders(200, body.size.toLong())
            request.responseBody.use { it.write(body) }
        }
        server.start()
        try {
            val engine = DefaultHarnessMobileEngine(EngineConfig({ "http://127.0.0.1:${server.address.port}" }, { null }), this)
            engine.selectSession("a")
            withTimeout(5000) { engine.activeSnapshot.first { it?.composerClarification != null } }
            engine.beginNewConversation()
            assertEquals(null, engine.activeSnapshot.value?.composerClarification)
            engine.selectSession("a")
            val restored = requireNotNull(engine.activeSnapshot.value)
            assertEquals("城市？", restored.composerClarification?.question)
            assertEquals(listOf("u1", "a1", "u2", "a2"), restored.conversation.map { it.id })
        } finally {
            coroutineContext.cancelChildren()
            release.countDown()
            server.stop(0)
            workers.shutdownNow()
        }
    }

    @Test
    fun slowDetailCannotReplaceCurrentSessionAndMetadataEditsKeepOlderMessages() = runBlocking {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val workers = Executors.newCachedThreadPool()
        val release = CountDownLatch(1)
        val date = "2026-01-01T00:00:00Z"
        fun fields(id: String) = """"id":"$id","title":"$id","createdAt":"$date","updatedAt":"$date""""
        server.executor = workers
        server.createContext("/api/agent/sessions") { request ->
            val id = request.requestURI.path.substringAfterLast('/')
            val older = request.requestURI.query?.contains("before=") == true
            val body = when {
                id == "sessions" -> """{"sessions":[{${fields("a")}},{${fields("b")}}]}"""
                request.requestMethod == "PATCH" -> """{"session":{${fields(id)},"isPinned":true}}"""
                else -> {
                    if (id == "a") release.await(5, TimeUnit.SECONDS)
                    val key = if (older) "old" else id
                    val page = if (older) "null" else """{"limit":1,"hasMore":true,"nextBefore":"cursor"}"""
                    val message = """{"id":"$key","sessionId":"$id","role":"user","kind":"text","content":"$key","createdAt":"$date"}"""
                    """{"session":{${fields(id)},"messages":[$message],"pagination":$page}}"""
                }
            }.encodeToByteArray()
            request.responseHeaders.add("Content-Type", "application/json")
            request.sendResponseHeaders(200, body.size.toLong())
            request.responseBody.use { it.write(body) }
        }
        server.start()
        try {
            val engine = DefaultHarnessMobileEngine(EngineConfig({ "http://127.0.0.1:${server.address.port}" }, { null }), this)
            fun state() = requireNotNull(engine.activeSnapshot.value)
            engine.refreshSessionList().getOrThrow()
            engine.selectSession("b")
            val slow = async { engine.selectSession("a") }
            withTimeout(3000) { engine.activeSnapshot.first { it?.sessionDetailLoading == true } }
            assertEquals("a", state().sessionId)
            assertTrue(state().conversation.isEmpty())
            engine.selectSession("b")
            release.countDown()
            slow.await()
            assertEquals("b", state().sessionId)
            engine.loadOlderMessages("b").getOrThrow()
            engine.setSessionPinned("b", true).getOrThrow()
            assertTrue(state().drawerSessions.single { it.id == "b" }.pinned)
            assertEquals(listOf("old", "b"), state().conversation.map { it.id })
            engine.beginNewConversation()
            assertTrue(state().conversation.isEmpty())
            engine.selectSession("a")
            assertEquals("a", state().conversation.single().id)
        } finally {
            release.countDown()
            server.stop(0)
            workers.shutdownNow()
        }
    }
}
