import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { createHash } from 'node:crypto';
import {
  AGENT_ERROR_CODES,
  type CreateRunResponse,
  type RunControlCommand,
  type RunControlResponse,
} from '@harness/agent-protocol';
import type { ChatProjectionSnapshot } from '../chat/chat.service';
import { ActiveRunRegistry } from './active-run.registry';
import { RunEventHub } from './run-event-hub';
import { RunExecutor } from './run.executor';
import { RunRepository } from './run.repository';
import { ModelAdapter } from '../model/model-adapter';
import { getConfiguredModel } from '../model/model-catalog';
import type { ReasoningEffort } from '@harness/agent-protocol';
import { PendingUserInputService } from './pending-user-input.service';
import { FilesService } from '../files/files.service';
import { AGENT_PROTOCOL_LIMITS } from '@harness/agent-protocol';
import { PrismaService } from '../database/prisma.service';
import { SkillRegistryService } from '../skills/skill-registry.service';
import { Logger } from 'nestjs-pino';
import { shortLogId } from '../shared/logging.utils';
import { compareMessageOrder } from '../chat/message-order';

@Injectable()
export class RunCommandService {
  constructor(
    @Inject(RunRepository) private readonly repository: RunRepository,
    @Inject(ActiveRunRegistry) private readonly registry: ActiveRunRegistry,
    @Inject(RunEventHub) private readonly events: RunEventHub,
    @Inject(RunExecutor) private readonly executor: RunExecutor,
    @Inject(ModelAdapter) private readonly modelAdapter: ModelAdapter,
    @Inject(PendingUserInputService) private readonly pendingInputs: PendingUserInputService,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ModuleRef) private readonly moduleRef: ModuleRef,
    @Inject(SkillRegistryService) private readonly skillRegistry: SkillRegistryService,
    @Inject(Logger) private readonly logger: Logger,
  ) {}

  // 校验请求并创建 Run；成功后注册初始 Snapshot，异步交给 Executor 执行。
  // 在数据库事务中创建 Run、User Message 和空 Assistant Draft，再异步启动 Executor。
  // HTTP 请求只负责“可靠接单”，不会持有到模型生成结束。
  // 校验模型和附件后，以同一幂等哈希创建用户消息、Run 和执行快照。
  async create(
    userId: string,
    sessionId: string,
    input: {
      content: string;
      idempotencyKey: string;
      pendingInputId?: string;
      model: string;
      reasoningEffort?: ReasoningEffort;
      attachmentId?: string;
      attachmentIds?: string[];
      artifactVersionContext?: {
        seriesId: string;
        baseArtifactId: string;
        expectedCurrentArtifactId: string;
        changeSummary?: string;
      };
      canvasContext?: {
        clientId: string;
        projectId: string;
      };
      skillNames?: string[];
    },
  ): Promise<CreateRunResponse> {
    const runId = crypto.randomUUID();
    const content = input.skillNames?.length
      ? `${input.skillNames.map((name) => `/${name}`).join(' ')} ${input.content}`
      : input.content;
    const userMessageId = crypto.randomUUID();
    const assistantMessageId = crypto.randomUUID();
    // idempotencyKey 只能重放同一 payload；相同键搭配不同正文必须明确冲突。
    // Vision A0 尚未验证开启思考的组合；这里在计算幂等哈希前统一生效值，
    // 避免调用方沿用普通对话默认配置而提交无效的视觉请求。
    const requestedReasoningEffort = input.reasoningEffort ?? 'high';
    const configuredModel = getConfiguredModel(input.model);
    if (!configuredModel)
      throw new ConflictException({
        code: 'MODEL_UNSUPPORTED',
        detail: '所选模型不可用，请刷新模型列表后重试。',
      });
    if (input.skillNames?.length) {
      for (const name of input.skillNames) {
        try {
          this.skillRegistry.read(name);
        } catch {
          throw new BadRequestException({
            code: 'SKILL_NOT_FOUND',
            detail: `Skill「${name}」不存在或不可用，请刷新技能列表后重试。`,
          });
        }
      }
    }
    const model = configuredModel.id;
    let attachmentIds = this.attachmentIdsFromInput(input);
    if (input.artifactVersionContext) {
      const context = input.artifactVersionContext;
      const series = await this.prisma.artifactSeries.findFirst({
        where: { id: context.seriesId, sessionId, userId },
        select: { currentArtifactId: true },
      });
      const base = await this.prisma.artifact.findFirst({
        where: {
          id: context.baseArtifactId,
          seriesId: context.seriesId,
          sessionId,
          userId,
          status: 'ready',
        },
        select: { fileId: true },
      });
      if (!series || !base || series.currentArtifactId !== context.expectedCurrentArtifactId)
        throw new ConflictException({
          code: AGENT_ERROR_CODES.artifactVersionConflict,
          detail: '产物已产生新版本，请基于最新版本重试。',
        });
      attachmentIds = [...new Set([...attachmentIds, base.fileId])];
    }
    const attachments = [];
    // 绑定前逐个校验 Session 归属和 ready 状态。
    for (const attachmentId of attachmentIds)
      attachments.push(await this.files.findReadyForSession(userId, sessionId, attachmentId));
    // 图片与通用文件分别计数，避免两类附件互相挤占名额。
    const imageAttachmentCount = attachments.filter(
      (attachment) => attachment.fileKind === 'image',
    ).length;
    const fileAttachmentCount = attachments.length - imageAttachmentCount;
    if (imageAttachmentCount > AGENT_PROTOCOL_LIMITS.sessionImageAttachmentsMax)
      throw new ConflictException({
        code: AGENT_ERROR_CODES.tooManyImageAttachments,
        detail: `一条消息最多支持 ${AGENT_PROTOCOL_LIMITS.sessionImageAttachmentsMax} 张图片。`,
      });
    if (fileAttachmentCount > AGENT_PROTOCOL_LIMITS.sessionFileAttachmentsMax)
      throw new ConflictException({
        code: AGENT_ERROR_CODES.tooManyFileAttachments,
        detail: `一条消息最多支持 ${AGENT_PROTOCOL_LIMITS.sessionFileAttachmentsMax} 个文件。`,
      });
    // 只有图片附件要求模型支持 Vision，文本文件不受影响。
    if (
      attachments.some((attachment) => attachment.fileKind === 'image') &&
      !configuredModel.supportsVision
    )
      throw new ConflictException({
        code: 'MODEL_VISION_UNSUPPORTED',
        detail: '当前模型不支持图片，请切换到 DeepSeek Vision。',
      });
    const reasoningEffort =
      attachmentIds.length || !configuredModel.reasoning.levels.includes(requestedReasoningEffort)
        ? configuredModel.reasoning.default
        : requestedReasoningEffort;
    const capability = this.modelAdapter.profile(model);
    if (!capability.reasoning.levels.includes(reasoningEffort))
      throw new ConflictException({
        code: 'REASONING_EFFORT_UNSUPPORTED',
        detail: '当前模型不支持所选推理强度。',
      });
    const payloadHash = createHash('sha256')
      .update(
        JSON.stringify({
          content,
          model,
          reasoningEffort,
          attachmentIds,
          artifactVersionContext: input.artifactVersionContext,
          canvasContext: input.canvasContext,
        }),
      )
      .digest('hex');
    let result;
    try {
      result = await this.repository.create({
        userId,
        sessionId,
        content,
        idempotencyKey: input.idempotencyKey,
        pendingInputId: input.pendingInputId,
        payloadHash,
        runId,
        userMessageId,
        assistantMessageId,
        provider: capability.provider,
        model,
        reasoningEffort,
        reasoningFormat: capability.reasoningFormat,
        attachmentIds,
        artifactVersionContext: input.artifactVersionContext,
        skillNames: input.skillNames,
      });
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        const existing = await this.repository.findByIdempotency(
          sessionId,
          input.idempotencyKey,
          userId,
        );
        if (existing) {
          if (existing.payloadHash !== payloadHash)
            throw new ConflictException({
              code: AGENT_ERROR_CODES.idempotencyConflict,
              detail: '相同幂等键已用于不同的请求内容。',
            });
          result = { kind: 'existing' as const, run: existing };
        } else throw this.busy();
      } else throw error;
    }
    if (result.kind === 'not_found')
      throw new NotFoundException({
        code: AGENT_ERROR_CODES.sessionNotFound,
        detail: '会话不存在。',
      });
    if (result.kind === 'conflict')
      throw new ConflictException({
        code: AGENT_ERROR_CODES.idempotencyConflict,
        detail: '相同幂等键已用于不同的请求内容。',
      });
    if (result.kind === 'busy') throw this.busy();
    if (result.kind === 'user_busy') {
      throw new ConflictException({
        code: 'USER_ACTIVE_RUN_LIMIT_REACHED',
        detail: '当前已有多个进行中的任务，请等待现有任务完成后再发起新任务。',
      });
    }
    const run = result.run;
    const snapshot = await this.repository.snapshot(run.id);
    if (!snapshot) throw new Error('CreatedRunSnapshotMissing');
    if (result.kind === 'created') {
      if (!input.idempotencyKey.startsWith('job-wakeup:')) {
        this.resetJobWakeBudget(sessionId);
      }
      // 先注册初始 Durable Snapshot，再让后台 Executor 发布第一个事件，避免首订阅找不到 Run。
      this.registry.register(snapshot);
      if (input.canvasContext) {
        const activeRun = this.registry.get(run.id);
        if (activeRun) {
          activeRun.canvasContext = {
            clientId: input.canvasContext.clientId,
            projectId: input.canvasContext.projectId,
          };
        }
      }
      this.logger.log(
        `Run 已接单 | Run=${shortLogId(run.id)} | 会话=${shortLogId(sessionId)} | 模型=${model} | 推理=${reasoningEffort} | 附件=${attachmentIds.length} | 幂等=新建`,
        RunCommandService.name,
      );
      setImmediate(() => this.executor.start(run.id));
    } else {
      this.logger.log(
        `Run 幂等重放 | Run=${shortLogId(run.id)} | 会话=${shortLogId(sessionId)} | 状态=${run.status}`,
        RunCommandService.name,
      );
    }
    return {
      sessionId: run.sessionId,
      runId: run.id,
      userMessageId: run.inputMessageId,
      assistantMessageId: run.assistantMessageId,
      status: run.status,
      eventsUrl: `/api/agent/runs/${run.id}/events`,
    };
  }

  async detail(runId: string, userId: string) {
    const detail = await this.repository.detail(runId, userId);
    if (!detail)
      throw new NotFoundException({
        code: AGENT_ERROR_CODES.runNotFound,
        detail: '运行不存在或不属于当前用户。',
      });
    return detail;
  }

  /**
   * 针对最新一条助手回复执行原地重新生成：
   * 1. 校验会话归属与无活跃 Run；
   * 2. 删除该条助手回复及其对应的上一条用户消息、关联 TranscriptItem（避免旧回复/旧提问进入新上下文）；
   * 3. 保留原用户提问正文与附件重新创建 Run。
   */
  async regenerate(
    userId: string,
    sessionId: string,
    assistantMessageId: string,
    input: {
      model: string;
      reasoningEffort?: ReasoningEffort;
      idempotencyKey: string;
    },
  ): Promise<CreateRunResponse> {
    const session = await this.prisma.session.findFirst({
      where: { id: sessionId, userId },
      select: { id: true },
    });
    if (!session) {
      throw new NotFoundException({
        code: AGENT_ERROR_CODES.sessionNotFound,
        detail: '会话不存在。',
      });
    }
    const activeRun = await this.prisma.agentRun.findFirst({
      where: { sessionId, status: { in: ['queued', 'running', 'cancel_requested'] } },
      select: { id: true },
    });
    if (activeRun) {
      throw new ConflictException({
        code: 'ACTIVE_RUN_EXISTS',
        detail: '当前会话有正在执行的任务，请等待完成后再重新生成。',
      });
    }

    const recentMessages = await this.prisma.message.findMany({
      where: { sessionId, userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 6,
      include: {
        attachments: { orderBy: { ordinal: 'asc' }, select: { fileId: true } },
      },
    });
    const ordered = [...recentMessages].sort(compareMessageOrder);
    const latestAssistant = ordered.at(-1);
    const prevUser = ordered.at(-2);
    if (
      !latestAssistant ||
      latestAssistant.id !== assistantMessageId ||
      latestAssistant.role !== 'assistant' ||
      !prevUser ||
      prevUser.role !== 'user'
    ) {
      throw new BadRequestException({
        code: AGENT_ERROR_CODES.invalidSessionRequest,
        detail: '仅支持对最新一条助手回复重新生成。',
      });
    }

    const attachmentIds = prevUser.attachments.map((item) => item.fileId);
    const metadata =
      typeof prevUser.metadata === 'object' && prevUser.metadata !== null
        ? (prevUser.metadata as Record<string, unknown>)
        : {};
    const skillNames = Array.isArray(metadata.skillNames)
      ? metadata.skillNames.filter((item): item is string => typeof item === 'string')
      : [];

    await this.prisma.$transaction(async (tx) => {
      await tx.modelTranscriptItem.deleteMany({
        where: {
          sessionId,
          OR: [
            { messageId: latestAssistant.id },
            { messageId: prevUser.id },
            ...(latestAssistant.runId ? [{ runId: latestAssistant.runId }] : []),
          ],
        },
      });
      await tx.message.deleteMany({
        where: {
          sessionId,
          userId,
          id: { in: [latestAssistant.id, prevUser.id] },
        },
      });
    });

    return this.create(userId, sessionId, {
      content: prevUser.content,
      idempotencyKey: input.idempotencyKey,
      model: input.model,
      reasoningEffort: input.reasoningEffort,
      ...(attachmentIds.length ? { attachmentIds } : {}),
      ...(skillNames.length ? { skillNames } : {}),
    });
  }

  // 返回当前进程最新 Snapshot；没有内存 Run 时退回数据库 Snapshot。
  async snapshot(runId: string, userId: string) {
    const snapshot = await this.repository.snapshot(runId, userId);
    if (!snapshot) this.notFound();
    // Active Run 优先返回进程内 Latest Snapshot；Registry 不存在时退回 PostgreSQL Checkpoint。
    const live = this.registry.get(runId)?.liveSnapshot;
    const control = this.executor.controlSnapshot(runId);
    const effective = control
      ? {
          ...(live ?? snapshot),
          control,
          ...(control.activeInterrupt
            ? { activeInterrupt: control.activeInterrupt }
            : { activeInterrupt: undefined }),
        }
      : (live ?? snapshot);
    // Pending Input 是持久化控制面状态，不能被过期的内存运行态覆盖。
    return { ...effective, pendingUserInputs: snapshot.pendingUserInputs };
  }

  async resumeFollowUpQueue(userId: string, sessionId: string) {
    const latest = await this.repository.latestTerminalProfile(sessionId);
    if (!latest)
      throw new ConflictException({ code: 'NO_TERMINAL_RUN', detail: '没有可恢复的已结束 Run。' });
    const pending = await this.repository.claimFollowUp(sessionId);
    if (!pending)
      throw new ConflictException({
        code: 'FOLLOW_UP_QUEUE_EMPTY',
        detail: 'Follow-up 队列为空。',
      });
    return this.create(userId, sessionId, {
      content: pending.content,
      idempotencyKey: `pending:${pending.id}`,
      pendingInputId: pending.id,
      model: latest.model,
      reasoningEffort: latest.reasoningEffort as ReasoningEffort,
    });
  }

  async sendFollowUp(userId: string, inputId: string) {
    const pending = await this.pendingInputs.findById(userId, inputId);
    if (!pending || pending.kind !== 'follow_up' || pending.status !== 'pending')
      throw new ConflictException({
        code: 'FOLLOW_UP_NOT_FOUND',
        detail: '该 Follow-up 已被发送、删除或不可发送。',
      });
    const latest = await this.repository.latestTerminalProfile(pending.sessionId);
    if (!latest)
      throw new ConflictException({ code: 'NO_TERMINAL_RUN', detail: '没有可发送的已结束 Run。' });
    const claimed = await this.pendingInputs.claimFollowUpById(inputId);
    if (!claimed)
      throw new ConflictException({
        code: 'FOLLOW_UP_NOT_FOUND',
        detail: '该 Follow-up 已被发送、删除或不可发送。',
      });
    return this.create(userId, pending.sessionId, {
      content: claimed.content,
      idempotencyKey: `pending:${claimed.id}`,
      pendingInputId: claimed.id,
      model: latest.model,
      reasoningEffort: latest.reasoningEffort as ReasoningEffort,
    });
  }

  async control(
    runId: string,
    userId: string,
    command: RunControlCommand,
  ): Promise<RunControlResponse> {
    this.logger.log(
      `Run 控制命令 | Run=${shortLogId(runId)} | 命令=${command.type}`,
      RunCommandService.name,
    );
    if (command.type === 'cancel') await this.cancel(runId, userId);
    else if (command.type === 'pause' || command.type === 'resume') {
      try {
        if (command.type === 'pause') this.executor.pause(runId);
        else this.executor.resume(runId);
      } catch (error) {
        if (error instanceof ConflictException) throw error;
        if (error instanceof Error && error.message === 'RUNTIME_NOT_FOUND')
          throw new ConflictException({
            code: 'RUNTIME_NOT_FOUND',
            detail: '当前 API 进程没有该 Run 的可控制 Runtime。',
          });
        throw error;
      }
    } else {
      try {
        if (command.type === 'respond')
          this.executor.respond(runId, command.interruptId, command.payload.answer);
        else if (command.type === 'approve' || command.type === 'reject')
          this.executor.decideApproval(runId, command.interruptId, command.decisions);
        else throw new Error('INVALID_RUN_COMMAND');
      } catch (error) {
        if (error instanceof ConflictException) throw error;
        if (error instanceof Error && error.message === 'RUNTIME_NOT_FOUND')
          throw new ConflictException({
            code: 'RUNTIME_NOT_FOUND',
            detail: '当前 API 进程没有该 Run 的可控制 Runtime。',
          });
        throw error;
      }
    }
    const snapshot = await this.snapshot(runId, userId);
    const control = snapshot.control ?? {
      runId,
      state: this.controlStateFromStatus(snapshot.status),
      phase: 'terminal' as const,
    };
    return { runId, control, snapshot };
  }

  // 请求取消 Run，并根据当前执行位置选择立即终止或交给 Executor 收尾。
  async cancel(runId: string, userId: string) {
    const snapshot = await this.repository.snapshot(runId, userId, { requireOwnership: true });
    if (!snapshot) this.notFound();
    if (
      snapshot.status === 'completed' ||
      snapshot.status === 'failed' ||
      snapshot.status === 'cancelled'
    ) {
      this.logger.log(
        `Run 取消忽略 | Run=${shortLogId(runId)} | 原因=已终态 | 状态=${snapshot.status}`,
        RunCommandService.name,
      );
      return { runId, status: snapshot.status };
    }
    this.logger.log(
      `Run 取消请求 | Run=${shortLogId(runId)} | 当前状态=${snapshot.status}`,
      RunCommandService.name,
    );
    const requestedStatus = await this.repository.requestCancel(runId);
    if (requestedStatus === 'cancelled') {
      this.logger.log(
        `Run 已取消(queued) | Run=${shortLogId(runId)}`,
        RunCommandService.name,
      );
      // queued Run 尚未进入 Runtime，Repository 已直接持久化 cancelled；内存中只补交终态观察事件。
      const active = this.registry.get(runId);
      if (active) {
        const cancelled = this.events.commit(runId, 'run.cancelled', {
          code: 'RUN_CANCELLED',
          detail: '用户已取消本次运行。',
        });
        if (cancelled) this.events.broadcast(runId, cancelled);
      }
      return { runId, status: requestedStatus };
    }
    if (requestedStatus !== 'cancel_requested') return { runId, status: requestedStatus };
    const active = this.registry.get(runId);
    if (active) {
      this.logger.log(
        `Run 取消已下发 Executor | Run=${shortLogId(runId)} | 状态=cancel_requested`,
        RunCommandService.name,
      );
      // running Run 先公开 cancel_requested，再 abort 本地 Runtime，由 Executor 持久化最终 cancelled。
      this.events.publish(runId, 'run.cancel_requested', { status: 'cancel_requested' });
      this.executor.requestCancel(runId);
      active.abortController.abort();
      return { runId, status: 'cancel_requested' as const };
    }
    this.logger.warn(
      `Run 取消跨实例落库 | Run=${shortLogId(runId)} | 原因=本进程无 Executor`,
      RunCommandService.name,
    );
    // 本实例没有 Executor 时无法等待本地 catch 收尾，直接用 Durable Snapshot 收敛取消状态。
    const projection: ChatProjectionSnapshot = {
      model: 'unknown',
      blocks: snapshot.blocks,
      executions: snapshot.executions,
      sources: snapshot.sources,
      toolCallCount: snapshot.toolCallCount,
      observability: snapshot.observability ?? {
        version: 1,
        modelRounds: [],
        totals: {
          promptTokens: null,
          completionTokens: null,
          cachedTokens: null,
          estimatedPromptTokens: 0,
          modelRoundDurationMs: 0,
        },
      },
    };
    await this.repository.terminal({
      runId,
      assistantMessageId: snapshot.assistantMessageId,
      status: 'cancelled',
      projection,
      lastEventSequence: snapshot.lastEventSequence,
      draftVersion: 1,
      error: { code: 'RUN_CANCELLED', detail: '用户已取消本次运行。' },
    });
    return { runId, status: 'cancelled' as const };
  }

  private attachmentIdsFromInput(input: {
    attachmentIds?: string[];
    attachmentId?: string;
  }): string[] {
    if (input.attachmentIds?.length) return input.attachmentIds;
    if (input.attachmentId) return [input.attachmentId];
    return [];
  }

  private controlStateFromStatus(
    status: string,
  ): 'completed' | 'cancelled' | 'failed' | 'running' {
    if (status === 'completed') return 'completed';
    if (status === 'cancelled') return 'cancelled';
    if (status === 'failed') return 'failed';
    return 'running';
  }

  // 创建 Session 忙碌错误，供多个入口复用。
  private busy(): ConflictException {
    return new ConflictException({
      code: AGENT_ERROR_CODES.sessionBusy,
      detail: '该会话已有一个正在执行的 Run。',
    });
  }

  // 创建 Run 不存在错误。
  private notFound(): never {
    throw new NotFoundException({
      code: AGENT_ERROR_CODES.runNotFound,
      detail: 'Run 不存在。',
    });
  }

  private resetJobWakeBudget(sessionId: string): void {
    type Watcher = { resetWakeBudget(sessionId: string): void };
    let WatcherClass: new (...args: never[]) => Watcher;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      WatcherClass = require('../sandbox/sandbox-job-watcher.service').SandboxJobWatcherService;
    } catch {
      return;
    }
    this.moduleRef.get(WatcherClass, { strict: false })?.resetWakeBudget(sessionId);
  }
}
