package com.harness.mobile.core.data

import com.harness.mobile.core.api.ApiProblem
import com.harness.mobile.core.api.EngineConfig
import io.ktor.client.HttpClient
import io.ktor.client.engine.mock.MockEngine
import io.ktor.client.engine.mock.respond
import io.ktor.client.plugins.contentnegotiation.ContentNegotiation
import io.ktor.http.*
import io.ktor.serialization.kotlinx.json.json
import kotlinx.coroutines.runBlocking
import kotlin.test.*

class HarnessIdentityTest {
    @Test fun currentUserRequiresCookieAndDistinguishesExpiryFromServiceFailure() = runBlocking {
        var status = HttpStatusCode.OK
        val engine = MockEngine { request ->
            assertEquals("/api/auth/me", request.url.encodedPath)
            assertEquals("harness_session=test", request.headers[HttpHeaders.Cookie])
            respond(
                if (status == HttpStatusCode.OK) """{"user":{"id":"u","displayName":"A","status":"active"}}""" else "{}",
                status,
                headersOf(HttpHeaders.ContentType, "application/json"),
            )
        }
        val http = HttpClient(engine) { install(ContentNegotiation) { json() } }
        try {
            val client = HarnessAuthClient(EngineConfig({ "http://localhost" }, { "harness_session=test" }), http)
            assertEquals("u", client.currentUser().id)
            for (failure in listOf(HttpStatusCode.Unauthorized, HttpStatusCode.ServiceUnavailable)) {
                status = failure
                assertEquals(failure.value, assertFailsWith<ApiProblem> { client.currentUser() }.problem.status)
            }
        } finally { http.close() }
    }
}
