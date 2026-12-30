package com.harness.agent.core

import android.content.Context
import com.harness.mobile.core.api.EngineConfig
import com.harness.mobile.core.auth.PlatformSessionTokenStore
import com.harness.mobile.core.auth.cookieHeader
import com.harness.mobile.core.data.HarnessAuthClient
import com.harness.agent.preview.PreviewAppPreferences
import com.harness.agent.preview.shouldExpireSession

/** Production 单例依赖：Engine + Auth 共用 token 与 Base URL。 */
class CoreServices(
    context: Context,
    private val preferences: PreviewAppPreferences,
) {
    val tokenStore = PlatformSessionTokenStore(context.applicationContext)
    fun hasValidSession(): Boolean = tokenStore.getToken() != null

    fun clearAuth() {
        tokenStore.clearToken()
    }

    suspend fun validateIdentity(): Boolean {
        val token = tokenStore.getToken() ?: return false
        val user = try {
            authClient().currentUser()
        } catch (failure: com.harness.mobile.core.api.ApiProblem) {
            if (!shouldExpireSession(failure.problem.status, tokenStore.getToken(), token)) return false
            null
        } catch (cancel: kotlinx.coroutines.CancellationException) {
            throw cancel
        } catch (_: Exception) { return false }
        if (tokenStore.getToken() != token) return false
        if (user == null || user.status != "active" || user.id.isBlank()) {
            clearAuth()
            preferences.refreshSessionTokenPresence()
            return false
        }
        preferences.updateAuthProfile(com.harness.agent.preview.PreviewAuthProfile(user.displayName, user.phone.orEmpty()))
        preferences.refreshSessionTokenPresence()
        return true
    }

    fun apiBaseUrl(): String = preferences.apiBaseUrl

    fun engineConfig(): EngineConfig =
        EngineConfig(
            apiBaseUrlProvider = { preferences.apiBaseUrl },
            getSessionCookieHeader = { tokenStore.cookieHeader() },
        )

    fun authClient(): HarnessAuthClient = HarnessAuthClient.create(engineConfig())
}
