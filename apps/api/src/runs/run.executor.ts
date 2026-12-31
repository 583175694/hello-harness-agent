import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import type { ChatStreamEvent, RunSnapshot } from '@harness/agent-protocol';
import { PrismaService } from '../database/prisma.service';
import { ChatService, type ChatProjectionSnapshot } from '../chat/chat.service';
import { SessionTitleService } from '../sessions/session-title.service';
import { ActiveRunRegistry } from './active-run.registry';
import { RunEventHub } from './run-event-hub';
import type { RunUploads } from '../run-storage/run-projection.archiver';
import { RunRepository } from './run.repository';
import { toAgentFailure } from '../shared/agent-failure.utils';
import {
  describeLogAgentUpstreamError,
  describeLogError,
  formatLogDuration,
  shortLogId,
} from '../shared/logging.utils';
import type { CompactionState } from '../context-engineering/context-engineering.types';
import { LatencyTrace } from '../shared/timing';
import {
  RuntimeLifecycleRegistry,
  type RuntimeControlSnapshot,
} from '../agent-runtime/runtime-lifecycle';
import type { ToolApprovalDecision } from '@harness/agent-protocol';
import { PendingUserInputService } from './pending-user-input.service';
import { McpRunLatchService } from '../mcp/mcp-run-latch.service';
import { CanvasToolsService } from '../canvas/canvas-tools.service';
import { ToolExposureService } from '../tools/tool-exposure/tool-exposure.service';
import type { Span } from '@opentelemetry/api';
import { UsageService } from '../usage/usage.service';
import { TracingService } from '../tracing/tracing.service';

@Injectable()
export class RunExecutor implements OnModuleDestroy {
  // execution Promise 独立于 SSE 连接；没有浏览器观察者时后台 Run 仍继续执行。
  private readonly executions = new Map<string, Promise<void>>();
  private shuttingDown = false;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ChatService) private readonly chat: ChatService,
    @Inject(ActiveRunRegistry) private readonly registry: ActiveRunRegistry,
    @Inject(RunEventHub) private readonly events: RunEventHub,
    @Inject(RunRepository) private readonly repository: RunRepository,
    @Inject(SessionTitleService) private readonly titles: SessionTitleService,
    @Inject(Logger) private readonly logger: Logger,
    @Inject(RuntimeLifecycleRegistry) private readonly lifecycles: RuntimeLifecycleRegistry,
    @Inject(PendingUserInputService) private readonly pendingInputs: PendingUserInputService,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
    @Inject(McpRunLatchService) private readonly mcpLatch: McpRunLatchService,
    @Inject(ToolExposureService) private readonly toolExposure: ToolExposureService,
    @Optional() @Inject(UsageService) private readonly usage?: UsageService,
    @Optional() @Inject(TracingService) private readonly tracing?: TracingService,
    @Optional() @Inject(CanvasToolsService) private readonly canvasTools?: CanvasToolsService,
  ) {}

  // 启动一个 Run 的后台执行，并防止同一进程重复启动。
  // 同一 API 实例内保证一个 Run 只有一个 Executor，数据库 start CAS 负责最终所有权确认。
  start(runId: string): void {
    if (this.executions.has(runId)) return;
    const execution = this.execute(runId).finally(() => this.executions.delete(runId));
    this.executions.set(runId, execution);
  }

  pause(runId: string): RuntimeControlSnapshot {
    const lifecycle = this.lifecycles.get(runId);
    if (!lifecycle) throw new Error('RUNTIME_NOT_FOUND');
    const before = lifecycle.snapshot();
    this.logger.log(
      `用户请求暂停 | Run=${shortLogId(runId)} | 状态=${before.state} | 阶段=${before.phase}`,
      RunExecutor.name,
    );
    const after = lifecycle.requestPause();
    this.logger.log(
      `暂停请求已进入 Runtime | Run=${shortLogId(runId)} | 状态=${after.state} | 阶段=${after.phase}`,
      RunExecutor.name,
    );
    return after;
  }

  resume(runId: string): RuntimeControlSnapshot {
    const lifecycle = this.lifecycles.get(runId);
    if (!lifecycle) throw new Error('RUNTIME_NOT_FOUND');
    const before = lifecycle.snapshot();
    this.logger.log(
      `用户请求恢复 | Run=${shortLogId(runId)} | 状态=${before.state} | 阶段=${before.phase}`,
      RunExecutor.name,
    );
    const after = lifecycle.resume();
    this.logger.log(
      `恢复请求已唤醒 Runtime | Run=${shortLogId(runId)} | 状态=${after.state} | 阶段=${after.phase}`,
      RunExecutor.name,
    );
    return after;
  }

  respond(runId: string, interruptId: string, answer: string): RuntimeControlSnapshot {
    const lifecycle = this.lifecycles.get(runId);
    if (!lifecycle) throw new Error('RUNTIME_NOT_FOUND');
    const snapshot = lifecycle.respond(interruptId, answer);
    this.logger.log(
      `澄清响应已提交 | Run=${shortLogId(runId)} | Interrupt=${shortLogId(interruptId)}`,
      RunExecutor.name,
    );
    return snapshot;
  }

  decideApproval(
    runId: string,
    interruptId: string,
    decisions: readonly ToolApprovalDecision[],
  ): RuntimeControlSnapshot {
    const lifecycle = this.lifecycles.get(runId);
    if (!lifecycle) throw new Error('RUNTIME_NOT_FOUND');
    const snapshot = lifecycle.decideApproval(interruptId, decisions);
    this.logger.log(
      `工具审批已提交 | Run=${shortLogId(runId)} | Interrupt=${shortLogId(interruptId)}`,
      RunExecutor.name,
    );
    return snapshot;
  }

  requestCancel(runId: string): void {
    this.lifecycles.get(runId)?.requestCancel();
  }

  controlSnapshot(runId: string): RuntimeControlSnapshot | undefined {
    return this.lifecycles.get(runId)?.snapshot();
  }

  // 停止时中止所有本地 Run，并等待执行 Promise 收尾。
  async onModuleDestroy(): Promise<void> {
    // 生命周期控制不跨进程恢复；关闭时主动 abort，并让 catch 路径收敛为 RUN_INTERRUPTED。
    this.shuttingDown = true;
    for (const run of this.registry.values()) {
      this.lifecycles.get(run.runId)?.requestCancel();
      run.abortController.abort();
    }
    await Promise.allSettled(this.executions.values());
  }

  // 执行完整 Run 生命周期：加载上下文、运行模型循环、持久化投影并提交终态。
  private async execute(runId: string): Promise<void> {
    const active = this.registry.get(runId);
    const stored = await this.repository.findOwnedInternal(runId);
    if (!active || !stored) {
      this.logger.warn(
        `Run 执行跳过 | Run=${shortLogId(runId)} | 原因=${!active ? '进程内未注册' : '数据库无记录'}`,
        RunExecutor.name,
      );
      return;
    }
    const ownerUserId = stored.session.userId;
    // 从接单（数据库已建 Run）到首个模型请求之间的全部工作都在首字前，逐段计时才能定位等待。
    // 以 Run 创建时间为零点，排队时间即真正的入队→开跑等待。
    const startupTrace = new LatencyTrace({ origin: stored.createdAt.getTime() });
    const queuedUntilMs = startupTrace.elapsedMs();
    if (!active.mcpSnapshot) {
      try {
        active.mcpSnapshot = await startupTrace.measure('MCP latch', async () =>
          this.toolExposure.annotateSnapshot(
            await this.mcpLatch.captureForUser(ownerUserId, runId),
          ),
        );
      } catch (error) {
        const failure = this.mcpLatchFailure(error);
        this.logger.warn(
          `MCP 快照绑定失败 | Run=${shortLogId(runId)} | 错误码=${failure.code} | 上游=${describeLogError(error)}`,
          RunExecutor.name,
        );
        const terminal = this.events.commit(runId, 'run.failed', failure);
        if (terminal) this.events.broadcast(runId, terminal);
        await this.repository.forceFail(runId, stored.assistantMessageId, failure);
        this.registry.remove(runId);
        return;
      }
    }
    if (active.canvasContext && this.canvasTools && !active.canvasContext.pluginTools) {
      active.canvasContext.pluginTools = await startupTrace.measure(
        'Canvas plugin tools latch',
        async () =>
          this.canvasTools!.latchPluginTools(
            ownerUserId,
            active.canvasContext!.clientId,
            active.canvasContext!.projectId,
            active.abortController.signal,
          ),
      );
    }
    let lastControlState: RuntimeControlSnapshot['state'] = 'running';
    let lastControlPhase: RuntimeControlSnapshot['phase'] = 'tool_loop';
    const lifecycle = this.lifecycles.create(
      runId,
      (control) => {
        if (control.state === lastControlState && control.phase === lastControlPhase) return;
        const phaseChanged = control.phase !== lastControlPhase;
        lastControlState = control.state;
        lastControlPhase = control.phase;
        const eventType = this.controlEventType(phaseChanged, control.state);
        if (eventType) {
          const payload = {
            type: eventType,
            control,
          };
          this.events.publish(runId, eventType, payload as never);
        }
      },
      (type, interrupt, control) => {
        const eventType = `interrupt.${type}` as
          'interrupt.created' | 'interrupt.resolved' | 'interrupt.cancelled';
        this.events.publish(runId, eventType, {
          type: `interrupt.${type}`,
          control,
          interrupt,
        } as never);
        if (type === 'created')
          this.events.publish(runId, 'run.waiting_for_user', {
            type: 'run.waiting_for_user',
            control,
            interrupt,
          } as never);
      },
    );
    const model = stored.model;
    // projection 是 Chat 业务状态；active.liveSnapshot 是加上 Run status/sequence 的传输快照。
    let projection: ChatProjectionSnapshot = {
      model,
      blocks: [],
      toolCallCount: 0,
      executions: [],
      sources: [],
      observability: {
        version: 1,
        modelRounds: [],
        totals: {
          promptTokens: 0,
          completionTokens: 0,
          cachedTokens: 0,
          estimatedPromptTokens: 0,
          modelRoundDurationMs: 0,
        },
      },
      plan: undefined,
    };
    const uploads: RunUploads = new Map();
    let draftVersion = 0;
    let lastFlushAt = Date.now();
    let maxCheckpointMs = 0;
    let lastFlushLength = 0;
    let stepSequence = 1;
    let compactionState: CompactionState | undefined;
    let pendingPartialText = '';
    const toolSteps = new Map<string, string>();
    const modelStepId = crypto.randomUUID();
    const heartbeat = setInterval(
      () => void this.repository.heartbeat(runId).catch(() => undefined),
      5_000,
    );
    const executeBody = async (runSpan?: Span): Promise<void> => {
      try {
      const mcpToolCount = active.mcpSnapshot?.entries.length ?? 0;
      this.logger.log(
        `Run 执行开始 | Run=${shortLogId(runId)} | 会话=${shortLogId(stored.sessionId)} | 模型=${stored.model} | 推理=${stored.reasoningEffort} | MCP工具=${mcpToolCount} | CatalogGen=${active.mcpSnapshot?.catalogGeneration ?? 'none'}`,
        RunExecutor.name,
      );
      // queued -> running 使用数据库 CAS；失败说明取消或其他执行者已经抢先改变状态。
      const started = await this.repository.start(runId);
      if (!started) {
        const latest = await this.repository.snapshot(runId);
        this.logger.warn(
          `Run 启动 CAS 失败 | Run=${shortLogId(runId)} | 当前状态=${latest?.status ?? 'unknown'}`,
          RunExecutor.name,
        );
        if (latest) this.events.updateSnapshot(runId, latest);
        return;
      }
      await this.acquireSandboxLease(stored.sessionId, runId);
      await this.repository.createStep({
        id: modelStepId,
        runId,
        sequence: stepSequence++,
        kind: 'model',
      });
      const startedEvent = this.events.publish(runId, 'run.started', { status: 'running' });
      if (startedEvent)
        active.liveSnapshot = {
          ...active.liveSnapshot,
          status: 'running',
          startedAt: new Date().toISOString(),
          lastEventSequence: startedEvent.seq,
        };
      const messages = await this.repository.loadTranscript(runId);
      const historicalWidgets = await this.repository.loadSessionWidgets(stored.sessionId);
      this.tracing?.setAttributes(runSpan, {
        'harness.startup_queued_ms': Math.round(queuedUntilMs),
        'harness.startup_to_loop_ms': Math.round(startupTrace.elapsedMs()),
        ...(this.tracing.shouldCaptureContent()
          ? (() => {
              const lastUserMessage = [...messages]
                .reverse()
                .find((item) => item.role === 'user');
              return lastUserMessage
                ? { 'input.value': this.tracing.sanitize(lastUserMessage.content) }
                : {};
            })()
          : {}),
      });
      // 首字前的时间全部在此汇总：排队、MCP latch、步骤/事件/transcript 落库。
      this.logger.log(
        `Run 启动耗时 | Run=${shortLogId(runId)} | 排队=${formatLogDuration(queuedUntilMs)} | 到 transcript=${formatLogDuration(startupTrace.elapsedMs())} | ${startupTrace.formatSegments()}`,
        RunExecutor.name,
      );
      this.logger.log(
        `Run 已进入模型循环 | Run=${shortLogId(runId)} | Transcript=${messages.length} 条 | Assistant=${shortLogId(stored.assistantMessageId)}`,
        RunExecutor.name,
      );
      for await (const event of this.chat.streamPrepared(
        {
          userId: ownerUserId,
          sessionId: stored.sessionId,
          runId,
          mcpSnapshot: active.mcpSnapshot,
          canvasContext: active.canvasContext,
          historicalWidgets,
          userMessageId: stored.inputMessageId,
          assistantMessageId: stored.assistantMessageId,
          messages,
          model: stored.model,
          reasoningEffort: stored.reasoningEffort as NonNullable<
            RunSnapshot['profile']
          >['reasoningEffort'],
          onTranscriptItem: (message) => this.repository.appendTranscriptItem(runId, message),
          onTranscriptFact: (fact) => this.repository.appendTranscriptFact(runId, fact),
          onCompactionState: (state) => {
            compactionState = state;
          },
        },
        active.abortController.signal,
        {
          // ChatService 在 yield Event 前交付对应完整 Projection，保证下方 commit 后能写入同版本状态。
          onProjection: async (next) => {
            projection = next;
          },
          onPendingPartialText: (text) => {
            pendingPartialText = text;
          },
          lifecycle,
          onBeforeModelRequest: async (_round, finalResponseOnly) => {
            if (finalResponseOnly) {
              const demoted = await this.pendingInputs.demotePendingSteers(stored.sessionId);
              if (demoted.length) {
                const snapshot = await this.repository.snapshot(runId);
                if (snapshot)
                  this.events.publish(runId, 'user_input.updated', {
                    type: 'user_input.updated',
                    pendingUserInputs: snapshot.pendingUserInputs ?? [],
                    demotedSteerIds: demoted.map((item) => item.id),
                    boundaryRoundSequence: _round,
                  });
              }
              return { messages: [] };
            }
            if (_round <= 1) return { messages: [] };
            const steers = await this.pendingInputs.claimSteers(stored.sessionId);
            const additions = steers.map((item) => ({
              role: 'user' as const,
              content: item.content,
            }));
            for (const message of additions)
              await this.repository.appendTranscriptItem(runId, message, { source: 'steer' });
            if (steers.length) {
              const snapshot = await this.repository.snapshot(runId);
              if (snapshot)
                this.events.publish(runId, 'user_input.updated', {
                  type: 'user_input.updated',
                  pendingUserInputs: snapshot.pendingUserInputs ?? [],
                  appliedSteerIds: steers.map((item) => item.id),
                  boundaryRoundSequence: _round,
                });
            }
            return {
              messages: additions,
              interventions: steers.map((item) => ({ inputId: item.id, content: item.content })),
            };
          },
        },
      )) {
        if (event.type === 'message.completed') continue;
        if (event.type === 'stream.failed') throw new Error(event.detail);
        if (event.type === 'model.round.completed') {
          const obs = event.observation;
          const hasProviderUsage = obs.promptTokens !== null || obs.completionTokens !== null;
          void this.usage?.record({
            userId: ownerUserId,
            sessionId: stored.sessionId,
            runId,
            roundSequence: obs.roundSequence,
            source: 'chat',
            provider: stored.provider,
            model: stored.model,
            promptTokens: hasProviderUsage ? (obs.promptTokens ?? 0) : obs.estimatedPromptTokens,
            completionTokens: hasProviderUsage ? (obs.completionTokens ?? 0) : 0,
            cachedTokens: hasProviderUsage ? (obs.cachedTokens ?? 0) : 0,
            isEstimated: !hasProviderUsage,
          });
          if (event.context) {
            active.liveSnapshot.context = structuredClone(event.context);
          }
        }
        // 先更新内存 Snapshot，再提交和广播事件，保证重连看到最新计划。
        if (event.type === 'plan.updated')
          active.liveSnapshot.plan = structuredClone(
            event.plan
              ? {
                  ...(event.explanation ? { explanation: event.explanation } : {}),
                  plan: event.plan,
                }
              : undefined,
          );
        // 用户可见变化统一遵循：分配 seq -> 更新 Live Snapshot -> 写 Tail -> 广播。
        // Projection 已由 onProjection 准备好，因此 Event 与 Snapshot 不会跨版本。
        const published = this.events.commit(runId, event.type, event);
        if (published) {
          this.updateLiveSnapshot(active.liveSnapshot, projection, published.seq);
          this.logProjectionOrder(runId, published.seq, event.type, projection);
          this.events.broadcast(runId, published);
        }
        if (event.type === 'tool.completed') {
          const execution = projection.executions.find((item) => item.toolCallId === event.toolCallId);
          if (execution) this.repository.stageToolOutput(runId, execution, uploads);
        }
        await this.persistSemanticBoundary(runId, event, toolSteps, () => stepSequence++);
        const length = this.contentLength(projection);
        // Tool 生命周期等语义边界立即 Checkpoint；文本和 reasoning 增量按时间或大小批量落库。
        if (
          !this.isBufferedStreamDelta(event.type) ||
          Date.now() - lastFlushAt >= 1_000 ||
          length - lastFlushLength >= 1_024
        ) {
          draftVersion += 1;
          // 写库前捕获不可变版本；异步事务期间产生的新 Event 只进入后续 Tail，不能混入本次水位。
          const checkpointStartedAt = Date.now();
          const checkpoint = structuredClone(active.liveSnapshot);
          const committed = await this.repository.flush(
            runId,
            stored.assistantMessageId,
            projection,
            checkpoint.lastEventSequence,
            draftVersion,
          );
          if (committed) this.events.checkpointCommitted(runId, checkpoint, draftVersion);
          lastFlushAt = Date.now();
          maxCheckpointMs = Math.max(maxCheckpointMs, lastFlushAt - checkpointStartedAt);
          lastFlushLength = length;
        }
      }
      await this.repository.finishStep(
        runId,
        modelStepId,
        'completed',
        undefined,
        undefined,
        {
          modelRounds: projection.observability?.modelRounds ?? [],
        },
      );
      this.tracing?.setAttributes(runSpan, {
        'harness.run_status': 'completed',
        ...this.runTraceSummary(projection),
        ...(this.tracing.shouldCaptureContent()
          ? {
              'output.value': this.tracing.sanitize(
                projection.blocks
                  .filter((block) => block.type === 'text')
                  .map((block) => block.content)
                  .join(''),
              ),
            }
          : {}),
      });
      // Terminal Event 特殊处理：先在内存分配精确 seq，但在数据库 CAS 成功前绝不广播成功。
      const previousSnapshot = structuredClone(active.liveSnapshot);
      const terminal = this.events.commit(runId, 'run.completed', { status: 'completed' });
      if (!terminal) return;
      this.updateLiveSnapshot(active.liveSnapshot, projection, terminal.seq, 'completed');
      draftVersion += 1;
      const terminalStartedAt = Date.now();
      const terminalCommitted = await this.repository.terminal({
        uploads,
        runId,
        assistantMessageId: stored.assistantMessageId,
        status: 'completed',
        projection,
        lastEventSequence: terminal.seq,
        draftVersion,
        context: active.liveSnapshot.context,
        ...(compactionState ? { compactionState } : {}),
      });
      if (!terminalCommitted) {
        // CAS 冲突说明合法终态已被其他竞争路径占用；撤销尚未广播的内存终态。
        this.logger.warn(
          `Run 终态 CAS 冲突 | Run=${shortLogId(runId)} | EventSeq=${terminal.seq} | DraftVersion=${draftVersion}`,
          RunExecutor.name,
        );
        this.events.rollback(runId, terminal, previousSnapshot);
        throw new Error('TERMINAL_CHECKPOINT_CONFLICT');
      }
      this.events.checkpointCommitted(runId, active.liveSnapshot, draftVersion);
      this.events.broadcast(runId, terminal);
      this.logger.log(
        `Run 正常结束 | Run=${shortLogId(runId)} | 会话=${shortLogId(stored.sessionId)} | EventSeq=${terminal.seq} | DraftVersion=${draftVersion} | 工具=${projection.toolCallCount} 次 | 最慢检查点=${maxCheckpointMs}ms | 终态提交=${Date.now() - terminalStartedAt}ms`,
        RunExecutor.name,
      );
      lifecycle.markTerminal('completed');
      active.liveSnapshot = { ...active.liveSnapshot, control: lifecycle.snapshot() };
      // Steer 可能在 final_answer 已开始流出后才提交；此时 onBeforeModelRequest
      // 已经执行完，不能再注入当前 Run。终态前最后一次条件降级确保它进入下一轮 Follow-up。
      await this.demotePendingSteersAtTerminal(runId, stored.sessionId);
      await this.startPendingFollowUp(
        stored.session.userId,
        stored.sessionId,
        stored.model,
        stored.reasoningEffort as NonNullable<RunSnapshot['profile']>['reasoningEffort'],
      );
      void this.generateFirstTitle(stored.sessionId);
    } catch (error) {
      // 用户取消与进程关闭使用同一个 AbortSignal，但必须映射为不同、不可混淆的终态原因。
      const cancelled = active.abortController.signal.aborted && !this.shuttingDown;
      const status = cancelled ? 'cancelled' : 'failed';
      const failure = this.runFailure(cancelled, error);
      if (cancelled) {
        this.logger.log(
          `Run 已取消 | Run=${shortLogId(runId)} | 会话=${shortLogId(stored.sessionId)}`,
          RunExecutor.name,
        );
      } else {
        this.logger.error(
          `Run 失败 | Run=${shortLogId(runId)} | 会话=${shortLogId(stored.sessionId)} | 错误码=${failure.code} | 详情=${failure.detail} | 上游=${describeLogAgentUpstreamError(error)}`,
          RunExecutor.name,
        );
      }
      await this.repository
        .finishStep(runId, modelStepId, status, undefined, failure, {
          modelRounds: projection.observability?.modelRounds ?? [],
        })
        .catch(() => undefined);
      this.tracing?.setAttributes(runSpan, {
        'harness.run_status': status,
        'harness.error_code': failure.code,
        ...this.runTraceSummary(projection),
      });
      const previousSnapshot = structuredClone(active.liveSnapshot);
      const terminal = this.events.commit(
        runId,
        cancelled ? 'run.cancelled' : 'run.failed',
        failure,
      );
      if (!terminal) return;
      this.updateLiveSnapshot(active.liveSnapshot, projection, terminal.seq, status, failure);
      draftVersion += 1;
      try {
        const terminalCommitted = await this.repository.terminal({
          uploads,
          runId,
          assistantMessageId: stored.assistantMessageId,
          status,
          projection,
          lastEventSequence: terminal.seq,
          draftVersion,
          context: active.liveSnapshot.context,
          partialAssistantText: pendingPartialText,
          error: failure,
        });
        if (terminalCommitted) {
          this.events.checkpointCommitted(runId, active.liveSnapshot, draftVersion);
          this.events.broadcast(runId, terminal);
          lifecycle.markTerminal(status);
          active.liveSnapshot = { ...active.liveSnapshot, control: lifecycle.snapshot() };
        } else {
          this.logger.warn(
            `Run 失败终态 CAS 冲突，强制落库 | Run=${shortLogId(runId)} | EventSeq=${terminal.seq} | 错误码=${failure.code}`,
            RunExecutor.name,
          );
          this.events.rollback(runId, terminal, previousSnapshot);
          await this.repository.forceFail(runId, stored.assistantMessageId, failure);
        }
      } catch (terminalError) {
        this.events.rollback(runId, terminal, previousSnapshot);
        await this.repository
          .forceFail(runId, stored.assistantMessageId, failure)
          .catch((fallbackError) => {
            this.logger.error(
              `Run终态兜底失败 | Run=${shortLogId(runId)} | 原始错误=${this.describeError(terminalError).code} | 原始上游=${describeLogAgentUpstreamError(terminalError)} | 兜底错误=${this.describeError(fallbackError).code} | 兜底上游=${describeLogAgentUpstreamError(fallbackError)}`,
              RunExecutor.name,
            );
          });
      }
    } finally {
      clearInterval(heartbeat);
      this.lifecycles.dispose(runId);
      await this.releaseSandbox(runId);
      // 先关闭 SSE，再短暂保留 Active Run，允许刚错过 terminal 的客户端读取最终 Live Snapshot。
      this.events.close(runId);
      setTimeout(() => this.registry.remove(runId), 60_000).unref();
    }
    };
    if (this.tracing) {
      await this.tracing.withSpan(
        'agent.run',
        {
          'openinference.span.kind': 'AGENT',
          'session.id': stored.sessionId,
          'user.id': ownerUserId,
          'harness.run_id': runId,
          'llm.model_name': stored.model,
          'harness.provider': stored.provider,
          'harness.reasoning_effort': stored.reasoningEffort,
        },
        executeBody,
      );
      return;
    }
    await executeBody();
  }

  private runTraceSummary(projection: ChatProjectionSnapshot) {
    const totals = projection.observability?.totals;
    const promptTokens = totals?.promptTokens ?? undefined;
    const completionTokens = totals?.completionTokens ?? undefined;
    const cachedTokens = totals?.cachedTokens ?? undefined;
    const cacheHitPct =
      promptTokens !== undefined &&
      promptTokens > 0 &&
      cachedTokens !== undefined &&
      cachedTokens !== null
        ? Math.round((cachedTokens / promptTokens) * 1000) / 10
        : undefined;
    const failedToolCount = projection.executions.filter(
      (execution) => execution.status === 'failed',
    ).length;

    return {
      'harness.model_rounds': projection.observability?.modelRounds.length ?? 0,
      'harness.tool_call_count': projection.toolCallCount,
      'harness.failed_tool_count': failedToolCount,
      'harness.prompt_tokens_total': promptTokens ?? undefined,
      'harness.completion_tokens_total': completionTokens ?? undefined,
      'harness.cached_tokens_total': cachedTokens ?? undefined,
      'harness.cache_hit_pct': cacheHitPct,
    };
  }

  private async acquireSandboxLease(sessionId: string, runId: string): Promise<void> {
    try {
      const { SandboxManagerService } = await import('../sandbox/sandbox-manager.service');
      const manager = this.moduleRef.get(SandboxManagerService, { strict: false });
      manager.acquireRunLease(sessionId, runId);
    } catch {
      // Sandbox 未启用时跳过
    }
  }

  private async releaseSandbox(runId: string): Promise<void> {
    try {
      const { SandboxManagerService } = await import('../sandbox/sandbox-manager.service');
      const manager = this.moduleRef.get(SandboxManagerService, { strict: false });
      await manager.releaseRunLease(runId);
    } catch (error) {
      this.logger.warn(
        `Sandbox 清理失败 | Run=${shortLogId(runId)} | 原因=${describeLogAgentUpstreamError(error)}`,
        RunExecutor.name,
      );
    }
  }

  private async startPendingFollowUp(
    userId: string,
    sessionId: string,
    model: string,
    reasoningEffort: NonNullable<RunSnapshot['profile']>['reasoningEffort'],
  ): Promise<void> {
    const pending = await this.pendingInputs.claimFollowUp(sessionId);
    if (!pending) return;
    const { RunCommandService } = await import('./run-command.service');
    const commands = this.moduleRef.get(RunCommandService, { strict: false });
    if (!commands) return;
    await commands.create(userId, sessionId, {
      content: pending.content,
      idempotencyKey: `pending:${pending.id}`,
      model,
      reasoningEffort,
      pendingInputId: pending.id,
    });
  }

  private async demotePendingSteersAtTerminal(runId: string, sessionId: string): Promise<void> {
    const demoted = await this.pendingInputs.demotePendingSteers(sessionId);
    if (!demoted.length) return;
    const snapshot = await this.repository.snapshot(runId);
    if (snapshot)
      this.events.publish(runId, 'user_input.updated', {
        type: 'user_input.updated',
        pendingUserInputs: snapshot.pendingUserInputs ?? [],
        demotedSteerIds: demoted.map((item) => item.id),
        boundaryRoundSequence: snapshot.observability?.modelRounds.length ?? 0,
      });
  }

  // 在工具开始或结束等语义边界写入诊断 Step。
  private async persistSemanticBoundary(
    runId: string,
    event: ChatStreamEvent,
    toolSteps: Map<string, string>,
    nextSequence: () => number,
  ): Promise<void> {
    // Step 是诊断/观测记录，不是 Runtime 恢复点；真正可恢复的是 Run UI Checkpoint。
    if (event.type === 'tool.started') {
      const stepId = crypto.randomUUID();
      toolSteps.set(event.toolCallId, stepId);
      await this.repository.createStep({
        id: stepId,
        runId,
        sequence: nextSequence(),
        kind: 'tool',
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        toolInput: event.input,
      });
    } else if (
      event.type === 'tool.completed' ||
      event.type === 'tool.failed' ||
      event.type === 'tool.cancelled'
    ) {
      const stepId = toolSteps.get(event.toolCallId);
      if (!stepId) return;
      await this.repository.finishStep(
        runId,
        stepId,
        this.toolStepStatus(event.type),
        event.type === 'tool.completed' ? event.result : undefined,
        event.type === 'tool.failed' || event.type === 'tool.cancelled'
          ? { code: event.code, detail: event.detail }
          : undefined,
      );
    }
  }

  // 用最新业务 Projection 更新进程内 Live Snapshot。
  private updateLiveSnapshot(
    snapshot: RunSnapshot,
    projection: ChatProjectionSnapshot,
    seq = snapshot.lastEventSequence,
    status = snapshot.status,
    error?: { code: string; detail: string },
  ): void {
    // 保持原对象引用，ActiveRunRegistry 与 EventHub 始终观察同一 Live Snapshot 实例。
    Object.assign(snapshot, {
      status,
      assistantContent: projection.blocks
        .filter((block) => block.type === 'text')
        .map((block) => block.content)
        .join(''),
      blocks: projection.blocks,
      executions: projection.executions,
      sources: projection.sources,
      toolCallCount: projection.toolCallCount,
      observability: projection.observability,
      ...(projection.plan ? { plan: structuredClone(projection.plan) } : {}),
      lastEventSequence: seq,
      ...(error ? { error } : {}),
    });
  }

  private isBufferedStreamDelta(type: ChatStreamEvent['type']): boolean {
    return type === 'message.delta' || type === 'reasoning.delta';
  }

  // 计算当前文本和 reasoning Projection 的总长度，用于控制 Draft 刷新频率。
  private contentLength(projection: ChatProjectionSnapshot): number {
    return projection.blocks
      .filter((block) => block.type === 'text' || block.type === 'reasoning')
      .reduce((total, block) => total + block.content.length, 0);
  }

  // 记录 Projection 内 Block 的稳定顺序，辅助排查模型轮次排序问题。
  // 记录事件序号与业务 Block 坐标，排查“服务端顺序正确但浏览器展示错位”时可直接对照。
  private logProjectionOrder(
    runId: string,
    eventSequence: number,
    eventType: ChatStreamEvent['type'],
    projection: ChatProjectionSnapshot,
  ): void {
    const order = projection.blocks
      .map((block) => `${block.type}:${block.roundSequence ?? '?'}:${block.blockSequence ?? '?'}`)
      .join(' > ');
    this.logger.debug(
      `Run投影顺序 | Run=${shortLogId(runId)} | Event=${eventSequence} | 类型=${eventType} | Blocks=${order || '空'}`,
      RunExecutor.name,
    );
  }

  // 将未知异常转换为稳定的客户端错误结构。
  private describeError(error: unknown): { code: string; detail: string } {
    return toAgentFailure(error);
  }

  // 在首轮回答完成后，异步生成并保存 Session 标题。
  private async generateFirstTitle(sessionId: string): Promise<void> {
    const messages = await this.prisma.message.findMany({
      where: { sessionId, role: { in: ['user', 'assistant'] } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const firstUser = messages.find((message) => message.role === 'user');
    const completedAssistants = messages.filter((message) => {
      if (message.role !== 'assistant' || typeof message.metadata !== 'object' || !message.metadata)
        return false;
      return (message.metadata as Record<string, unknown>).deliveryStatus === 'completed';
    });
    if (!firstUser || completedAssistants.length !== 1) return;
    try {
      const title = await this.titles.generate(firstUser.content, completedAssistants[0]!.content, {
        userId: firstUser.userId,
        sessionId,
      });
      await this.prisma.session.update({ where: { id: sessionId }, data: { title } });
    } catch (error) {
      this.logger.warn(
        `会话标题生成失败 | 会话=${shortLogId(sessionId)} | 原因=${describeLogAgentUpstreamError(error)}`,
        RunExecutor.name,
      );
    }
  }

  private controlEventType(
    phaseChanged: boolean,
    state: RuntimeControlSnapshot['state'],
  ):
    | 'run.phase_changed'
    | 'run.pause_requested'
    | 'run.paused'
    | 'run.resuming'
    | 'run.resumed'
    | undefined {
    if (phaseChanged) return 'run.phase_changed';
    if (state === 'pause_requested') return 'run.pause_requested';
    if (state === 'paused') return 'run.paused';
    if (state === 'resuming') return 'run.resuming';
    if (state === 'running') return 'run.resumed';
    return undefined;
  }

  private mcpLatchFailure(error: unknown): { code: string; detail: string } {
    const described = this.describeError(error);
    if (described.code !== 'UNKNOWN_ERROR') return described;
    return { code: 'MCP_LATCH_FAILED', detail: described.detail || 'MCP 快照绑定失败。' };
  }

  private runFailure(cancelled: boolean, error: unknown): { code: string; detail: string } {
    if (cancelled) return { code: 'RUN_CANCELLED', detail: '用户已取消本次运行。' };
    if (this.shuttingDown)
      return { code: 'RUN_INTERRUPTED', detail: '服务已停止，本次运行未自动恢复。' };
    return this.describeError(error);
  }

  private toolStepStatus(
    type: 'tool.completed' | 'tool.failed' | 'tool.cancelled',
  ): 'completed' | 'cancelled' | 'failed' {
    if (type === 'tool.completed') return 'completed';
    if (type === 'tool.cancelled') return 'cancelled';
    return 'failed';
  }
}
