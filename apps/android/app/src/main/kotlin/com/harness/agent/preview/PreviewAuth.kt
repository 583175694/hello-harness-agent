package com.harness.agent.preview

enum class PreviewComposerBlockKind {
    NONE,
    LOGIN_REQUIRED,
    TRANSCRIPT_INCOMPATIBLE,
}

data class PreviewAuthProfile(
    val displayName: String,
    val phone: String,
)

/** A delayed response for an earlier login cannot revoke the current session. */
internal fun shouldExpireSession(status: Int, currentToken: String?, requestToken: String): Boolean =
    status == 401 && currentToken == requestToken
