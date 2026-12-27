package com.harness.mobile.core.engine

import com.harness.mobile.core.api.ApiProblem
import com.harness.mobile.core.api.EngineConfig
import com.harness.mobile.core.api.isAuthRequired
import com.harness.mobile.core.api.RunStreamEvent
import com.harness.mobile.core.data.HarnessRunsClient
import com.harness.mobile.core.data.RunSseSubscriber
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlin.coroutines.coroutineContext

/**
 * Aligns with [observeRunConnection] in agent-conversation / Web:
 * getRun once per connect attempt, then SSE only (no periodic getRun during subscribe).
 */
internal class RunObserverLoop(
    config: EngineConfig,
) {
    private val runsClient = HarnessRunsClient.create(config)
    private val sse = RunSseSubscriber.create(config)
    private val reducer = RunLiveReducer()

    suspend fun observeRun(
        initial: LiveRunState,
        skipInitialSnapshot: Boolean = false,
        onState: suspend (LiveRunState, Boolean) -> Unit,
        onTerminal: suspend (LiveRunState) -> Unit,
        onReconnecting: suspend () -> Unit = {},
        onConnected: suspend () -> Unit = {},
    ) {
        var live = initial
        var lastFailure: Exception
        onState(live, true)

        val delays = OBSERVER_RETRY_DELAYS_MS + RunObserverSchedule.reconnectWaitPlan()
        for ((index, waitMs) in delays.withIndex()) {
            if (index > 0) onReconnecting()
            if (waitMs > 0) delay(waitMs)
            if (!coroutineContext.isActive) return
            try {
                if (!(skipInitialSnapshot && index == 0)) {
                    live = reducer.applySnapshot(live, runsClient.getRun(live.runId))
                    if (!coroutineContext.isActive) return
                    onState(live, true)
                    onConnected()
                    if (isTerminal(live.deliveryStatus)) break
                }
                sse.subscribeRun(live.runId, live.cursor) { event ->
                    val result = reducer.applyEvent(live, event)
                    if (result.gap) throw RunSseGapException(live.runId)
                    if (!result.duplicate) {
                        live = result.state
                        onState(live, event.type.publishesRunUiImmediately())
                        if (isTerminalEvent(event) || isTerminal(live.deliveryStatus)) throw TerminalReceived()
                    }
                }
                lastFailure = RunSseGapException(live.runId)
            } catch (_: TerminalReceived) {
                break
            } catch (error: Exception) {
                if (!coroutineContext.isActive) return
                if (error.isAuthFailure()) throw error
                lastFailure = error
            }
            if (index == delays.lastIndex) throw lastFailure
        }
        if (coroutineContext.isActive) onTerminal(live)
    }

    private class TerminalReceived : Exception()

    private fun isTerminalEvent(event: RunStreamEvent): Boolean = isTerminalRunStreamEvent(event)

    private fun isTerminal(status: String): Boolean = isRunTerminalStatus(status)
}

private fun Exception.isAuthFailure(): Boolean =
    (this as? ApiProblem)?.problem?.isAuthRequired() == true

object RunObserverSchedule {
    val inConnectionRetryDelaysMs: List<Long> = listOf(0L, 1_000L, 2_000L, 4_000L, 8_000L)
    val reconnectDelaysMs: List<Long> = listOf(30_000L, 60_000L, 120_000L)
    const val reconnectMaxTotalMs: Long = 300_000L

    /** 30s → 60s → 120s 循环，最后一次按剩余预算截断，总时长不超过 5 分钟。 */
    fun reconnectWaitPlan(): List<Long> {
        val plan = mutableListOf<Long>()
        var elapsed = 0L
        var attempt = 0
        while (elapsed < reconnectMaxTotalMs) {
            val waitMs = minOf(reconnectDelaysMs[attempt % reconnectDelaysMs.size], reconnectMaxTotalMs - elapsed)
            plan += waitMs
            elapsed += waitMs
            attempt += 1
        }
        return plan
    }
}

internal val OBSERVER_RETRY_DELAYS_MS = RunObserverSchedule.inConnectionRetryDelaysMs

/** Tool and run lifecycle events paint immediately; text deltas may coalesce one frame. */
internal fun String.publishesRunUiImmediately(): Boolean =
    startsWith("tool.") ||
        startsWith("run.") ||
        this == "model.round.completed" ||
        this == "interrupt.created" ||
        this == "interrupt.resolved" ||
        this == "interrupt.cancelled" ||
        this == "user.intervention"

internal class RunSseGapException(
    val runId: String,
) : Exception("Run SSE gap for $runId")
