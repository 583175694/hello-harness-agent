import { ProjectMessageSearch } from '../projects/project-message-search';
import {ConflictException} from '@nestjs/common';
import { Inject, Injectable, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  assistantResearchProjectionSchema,
  runObservabilitySchema,
  type AgentRunStatus,
  type MessageWidget,
  type RunContextDebug,
  type RunSnapshot,
  type ResearchSourceSnapshot,
  type ToolExecutionSnapshot,
} from '@harness/agent-protocol';
import { PrismaService } from '../database/prisma.service';
import { extractProjectionFromMetadata } from '../run-storage/metadata-migration.utils';
import {
  RunProjectionArchiver,
  type RunProjectionInput,
  type RunUploads,
} from '../run-storage/run-projection.archiver';
import type { ChatProjectionSnapshot } from '../chat/chat.service';
import type { ModelMessage, ModelToolCall } from '../model/model-adapter';
import type { CompactionState } from '../context-engineering/context-engineering.types';
import type { AgentRuntimeEvent } from '../agent-runtime/agent-runtime.types';
import { ActiveRunRegistry } from './active-run.registry';

const ACTIVE_STATUSES = ['queued', 'running', 'cancel_requested'] as const;
const STALE_HEARTBEAT_MS = 120_000;
const RECONCILIATION_INTERVAL_MS = 30_000;
const MAX_ACTIVE_RUNS_PER_USER_DEFAULT = 2;

function resolveMaxActiveRunsPerUser(): number {
  const raw = process.env.MAX_ACTIVE_RUNS_PER_USER;
  const parsed = raw ? Number(raw) : MAX_ACTIVE_RUNS_PER_USER_DEFAULT;
  return Number.isFinite(parsed) && parsed > 0
    ? Math.floor(parsed)
    : MAX_ACTIVE_RUNS_PER_USER_DEFAULT;
}

/** flush/terminal 仅写 DB 行，对象存储已在事务外完成。 */
const RUN_CHECKPOINT_TRANSACTION_OPTIONS = {
  maxWait: 10_000,
  timeout: 10_000,
} as const;

@Injectable()
export class RunRepository implements OnModuleInit, OnModuleDestroy {
  // ownerInstanceId 只用于当前单进程执行隔离和重启清理，不等同于分布式 Worker fencing token。
  readonly instanceId = crypto.randomUUID();
  private reconciliationTimer?: NodeJS.Timeout;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RunProjectionArchiver) private readonly projectionArchiver: RunProjectionArchiver,
    @Optional() @Inject(ActiveRunRegistry) private readonly activeRuns?: ActiveRunRegistry,
    @Optional() @Inject(ProjectMessageSearch) private readonly projectSearch?: ProjectMessageSearch,
  ) {}

  // 启动时仅收敛心跳过期的遗留 Active Run，避免多实例或滚动发布误杀健康任务；并启动过期 heartbeat 检查。
  async onModuleInit(): Promise<void> {
    const staleBefore = new Date(Date.now() - STALE_HEARTBEAT_MS);
    await this.interruptRuns(
      {
        status: { in: [...ACTIVE_STATUSES] },
        OR: [
          { heartbeatAt: { lt: staleBefore } },
          { heartbeatAt: null, createdAt: { lt: staleBefore } },
        ],
      },
      { excludeCurrentOwner: true, staleBefore },
    );
    this.reconciliationTimer = setInterval(() => {
      const staleBefore = new Date(Date.now() - STALE_HEARTBEAT_MS);
      void this.interruptRuns(
        {
          status: { in: [...ACTIVE_STATUSES] },
          OR: [
            { heartbeatAt: { lt: staleBefore } },
            { heartbeatAt: null, createdAt: { lt: staleBefore } },
          ],
        },
        { excludeCurrentOwner: false, staleBefore },
      );
    }, RECONCILIATION_INTERVAL_MS);
    this.reconciliationTimer.unref();
  }

  // 停止后台 reconciliation 定时器。
  onModuleDestroy(): void {
    if (this.reconciliationTimer) clearInterval(this.reconciliationTimer);
  }

  // 将不属于当前实例或已失联的 Active Run 标记为中断失败。
  private async interruptRuns(
    where: Prisma.AgentRunWhereInput,
    options?: { excludeCurrentOwner?: boolean; staleBefore?: Date },
  ): Promise<void> {
    const excludeCurrentOwner = options?.excludeCurrentOwner ?? true;
    const staleBefore = options?.staleBefore;
    // 排除当前实例仍持有并持续 heartbeat 的 Run，避免 reconciliation 杀死本地正常执行。
    const interrupted = await this.prisma.agentRun.findMany({
      where: {
        AND: [
          where,
          ...(excludeCurrentOwner ? [{ NOT: { ownerInstanceId: this.instanceId } }] : []),
        ],
      },
      include: { messages: { where: { role: 'assistant' } } },
    });
    for (const run of interrupted) {
      const live =
        run.ownerInstanceId === this.instanceId ? this.activeRuns?.get(run.id) : undefined;
      if (
        live &&
        ACTIVE_STATUSES.includes(live.liveSnapshot.status as (typeof ACTIVE_STATUSES)[number])
      ) {
        continue;
      }
      const message = run.messages.find((item) => item.id === run.assistantMessageId);
      const metadata = this.metadata(message?.metadata);
      await this.prisma.$transaction(async (tx) => {
        const updated = await tx.agentRun.updateMany({
          where: {
            id: run.id,
            status: { in: [...ACTIVE_STATUSES] },
            ...(staleBefore
              ? {
                  OR: [
                    { heartbeatAt: { lt: staleBefore } },
                    { heartbeatAt: null, createdAt: { lt: staleBefore } },
                  ],
                }
              : {}),
          },
          data: {
            status: 'failed',
            errorCode: 'RUN_INTERRUPTED',
            errorDetail: '服务已重启，本次运行未自动恢复。',
            endedAt: new Date(),
            version: { increment: 1 },
          },
        });
        if (updated.count !== 1) return;
        if (message) {
          await tx.message.update({
            where: { id: message.id },
            data: {
              metadata: {
                ...metadata,
                deliveryStatus: 'failed',
                runId: run.id,
                error: {
                  code: 'RUN_INTERRUPTED',
                  detail: '服务已重启，本次运行未自动恢复。',
                },
              } as Prisma.InputJsonValue,
            },
          });
        }
        await this.closeOrRollbackActiveTranscript(tx, {
          runId: run.id,
          sessionId: run.sessionId,
          assistantMessageId: run.assistantMessageId,
          status: 'failed',
          error: {
            code: 'RUN_INTERRUPTED',
            detail: '服务已重启，本次运行未自动恢复。',
          },
          runProfile: {
            provider: run.provider,
            model: run.model,
            reasoningEffort: run.reasoningEffort,
            reasoningFormat: run.reasoningFormat,
          },
        });
      });
    }
  }

  // 立即收敛指定会话中已经失联的 Run，供删除等管理操作复用。
  async interruptStaleForSession(sessionId: string): Promise<void> {
    const staleBefore = new Date(Date.now() - STALE_HEARTBEAT_MS);
    await this.interruptRuns(
      {
        sessionId,
        status: { in: [...ACTIVE_STATUSES] },
        OR: [
          { heartbeatAt: { lt: staleBefore } },
          { heartbeatAt: null, createdAt: { lt: staleBefore } },
        ],
      },
      { excludeCurrentOwner: false, staleBefore },
    );
  }

  // 进程内 Executor 意外退出时的最后一道数据库兜底，避免 Run 永久停留在 active。
  async forceFail(
    runId: string,
    assistantMessageId: string,
    failure: { code: string; detail: string },
  ): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.agentRun.updateMany({
        where: { id: runId, status: { in: [...ACTIVE_STATUSES] } },
        data: {
          status: 'failed',
          errorCode: failure.code,
          errorDetail: failure.detail,
          activeStepId: null,
          endedAt: new Date(),
          heartbeatAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) return false;
      const message = await tx.message.findUnique({ where: { id: assistantMessageId } });
      if (message) {
        const prior = this.metadata(message.metadata);
        await tx.message.update({
          where: { id: assistantMessageId },
          data: {
            metadata: {
              ...(typeof prior.model === 'string' ? { model: prior.model } : {}),
              deliveryStatus: 'failed',
              runId,
              error: failure,
              ...(typeof prior.draftVersion === 'number'
                ? { draftVersion: prior.draftVersion }
                : {}),
              ...(typeof prior.lastEventSequence === 'number'
                ? { lastEventSequence: prior.lastEventSequence }
                : {}),
              agent:
                prior.agent && typeof prior.agent === 'object' && !Array.isArray(prior.agent)
                  ? {
                      toolCallCount:
                        typeof (prior.agent as Record<string, unknown>).toolCallCount === 'number'
                          ? ((prior.agent as Record<string, unknown>).toolCallCount as number)
                          : 0,
                      detailRef: runId,
                    }
                  : { toolCallCount: 0, detailRef: runId },
            } as Prisma.InputJsonValue,
          },
        });
      }
      const run = await tx.agentRun.findUnique({
        where: { id: runId },
        select: {
          sessionId: true,
          provider: true,
          model: true,
          reasoningEffort: true,
          reasoningFormat: true,
        },
      });
      if (run) {
        await this.closeOrRollbackActiveTranscript(tx, {
          runId,
          sessionId: run.sessionId,
          assistantMessageId,
          status: 'failed',
          error: failure,
          runProfile: {
            provider: run.provider,
            model: run.model,
            reasoningEffort: run.reasoningEffort,
            reasoningFormat: run.reasoningFormat,
          },
        });
      } else {
        await tx.modelTranscriptItem.deleteMany({ where: { runId, state: 'active' } });
      }
      return true;
    });
  }

  // 在一个事务中完成 Session 校验、幂等检查、并发检查和 Run 初始化。
  // 在单事务中创建 User Message、可选附件关系、AgentRun 和 transcript 首项。
  async create(input: {
    userId: string;
    sessionId: string;
    content: string;
    idempotencyKey: string;
    payloadHash: string;
    runId: string;
    userMessageId: string;
    assistantMessageId: string;
    pendingInputId?: string;
    provider: string;
    model: string;
    reasoningEffort: string;
    reasoningFormat?: string;
    attachmentIds?: string[];
    artifactVersionContext?: {
      seriesId: string;
      baseArtifactId: string;
      expectedCurrentArtifactId: string;
      changeSummary?: string;
    };
    skillNames?: string[];
  }) {
    // Session 校验、幂等判定、单 Session Active Run 限制和两条初始消息必须同事务完成。
    const result = await this.prisma.$transaction(async (tx) => {
      const session = await tx.session.findFirst({
        where: { id: input.sessionId, userId: input.userId },
      });
      if (!session) return { kind: 'not_found' as const };
      if(session.moveId||session.removingAt)throw new ConflictException('会话正在迁移或删除。');
      await tx.$queryRaw`SELECT workspace_lock_session(${session.id})::text`;
      const locked=await tx.session.findFirst({where:{id:session.id,userId:input.userId}});
      if(!locked||locked.projectId!==session.projectId)throw new ConflictException('会话归属已变化，请刷新。');
      const existing = await tx.agentRun.findUnique({
        where: {
          sessionId_idempotencyKey: {
            sessionId: input.sessionId,
            idempotencyKey: input.idempotencyKey,
          },
        },
      });
      if (existing)
        return existing.payloadHash === input.payloadHash
          ? { kind: 'existing' as const, run: existing }
          : { kind: 'conflict' as const };
      const active = await tx.agentRun.findFirst({
        where: { sessionId: input.sessionId, status: { in: [...ACTIVE_STATUSES] } },
      });
      if (active) return { kind: 'busy' as const };
      const userActiveCount = await tx.agentRun.count({
        where: {
          session: { userId: input.userId },
          status: { in: [...ACTIVE_STATUSES] },
        },
      });
      if (userActiveCount >= resolveMaxActiveRunsPerUser()) {
        return { kind: 'user_busy' as const };
      }
      const lastTranscript = await tx.modelTranscriptItem.findFirst({
        where: { sessionId: input.sessionId },
        orderBy: { sequence: 'desc' },
      });
      const firstSequence = (lastTranscript?.sequence ?? 0) + 1;
      const userMessageMetadata = {
        ...(input.pendingInputId ? { pendingInputId: input.pendingInputId } : {}),
        ...(input.skillNames?.length ? { skillNames: input.skillNames } : {}),
      };
      const run = await tx.agentRun.create({
        data: {
          id: input.runId,
          sessionId: input.sessionId,
          inputMessageId: input.userMessageId,
          assistantMessageId: input.assistantMessageId,
          idempotencyKey: input.idempotencyKey,
          payloadHash: input.payloadHash,
          provider: input.provider,
          model: input.model,
          reasoningEffort: input.reasoningEffort,
          reasoningFormat: input.reasoningFormat,
          ...(input.artifactVersionContext
            ? { metadata: { artifactVersionContext: input.artifactVersionContext } }
            : {}),
          messages: {
            create: [
              {
                id: input.userMessageId,
                userId: input.userId,
                sessionId: input.sessionId,
                role: 'user',
                kind: 'user_message',
                content: input.content,
                ...(Object.keys(userMessageMetadata).length
                  ? { metadata: userMessageMetadata }
                  : {}),
              },
              {
                id: input.assistantMessageId,
                userId: input.userId,
                sessionId: input.sessionId,
                role: 'assistant',
                kind: 'assistant_delivery',
                content: '',
                metadata: {
                  deliveryStatus: 'streaming',
                  runId: input.runId,
                  draftVersion: 0,
                  lastEventSequence: 0,
                  agent: { toolCallCount: 0, detailRef: input.runId },
                },
              },
            ],
          },
        },
      });
      for (const [ordinal, fileId] of (input.attachmentIds ?? []).entries())
        await tx.messageAttachment.create({
          data: {
            id: crypto.randomUUID(),
            messageId: input.userMessageId,
            fileId,
            ordinal,
          },
        });
      await tx.modelTranscriptItem.create({
        data: {
          id: crypto.randomUUID(),
          sessionId: input.sessionId,
          runId: input.runId,
          messageId: input.userMessageId,
          sequence: firstSequence,
          runSequence: 1,
          kind: 'user',
          state: 'active',
          content: input.content,
          provider: input.provider,
          model: input.model,
          reasoningEffort: input.reasoningEffort,
          reasoningFormat: input.reasoningFormat,
          metadata: input.attachmentIds?.length
            ? { attachmentIds: input.attachmentIds }
            : undefined,
        },
      });
      if (session.projectId)
        await tx.project.update({
          where: { id: session.projectId, userId: input.userId, deletingAt: null },
          data: { lastActivityAt: new Date() },
        });
      await tx.session.update({ where: { id: input.sessionId }, data: { updatedAt: new Date() } });
      return { kind: 'created' as const, run, projectId: session.projectId };
    });
    if (result.kind === 'created') {
      if (result.projectId)
        this.projectSearch?.schedule(input.userId, result.projectId, input.userMessageId, input.runId);
      return { kind: result.kind, run: result.run };
    }
    return result;
  }

  // 查询当前用户拥有的 Run，并带出 Assistant 消息。
  async findOwned(runId: string, userId: string) {
    return this.prisma.agentRun.findFirst({
      where: { id: runId, session: { userId } },
      include: {
        messages: { where: { role: 'assistant' } },
        detail: true,
        session: { select: { userId: true } },
      },
    });
  }

  private async findReadableRun(runId: string, userId?: string, requireOwnership?: boolean) {
    if (requireOwnership && userId) return this.findOwned(runId, userId);
    if (userId) {
      const owned = await this.findOwned(runId, userId);
      if (owned) return owned;
    }
    return this.findOwnedInternal(runId);
  }

  // Executor 内部使用：不校验 HTTP 用户，但返回 session.userId。
  async findOwnedInternal(runId: string) {
    return this.prisma.agentRun.findFirst({
      where: { id: runId },
      include: {
        messages: { where: { role: 'assistant' } },
        detail: true,
        session: { select: { userId: true } },
      },
    });
  }

  // 根据幂等键查询当前用户在指定 Session 下的历史 Run。
  async findByIdempotency(sessionId: string, idempotencyKey: string, userId: string) {
    return this.prisma.agentRun.findFirst({
      where: { sessionId, idempotencyKey, session: { userId } },
    });
  }

  async latestTerminalProfile(sessionId: string) {
    return this.prisma.agentRun.findFirst({
      where: { sessionId, status: { in: ['completed', 'failed', 'cancelled'] } },
      orderBy: { createdAt: 'desc' },
      select: { model: true, reasoningEffort: true },
    });
  }

  async claimFollowUp(sessionId: string) {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.pendingUserInput.findFirst({
        where: { sessionId, kind: 'follow_up', status: 'pending' },
        orderBy: { sequence: 'asc' },
      });
      if (!row) return undefined;
      const result = await tx.pendingUserInput.updateMany({
        where: { id: row.id, status: 'pending' },
        data: { status: 'consumed' },
      });
      return result.count ? row : undefined;
    });
  }

  // 从数据库中的 Run 和 Assistant Draft 组装可返回给客户端的 Snapshot。
  async snapshot(
    runId: string,
    userId?: string,
    options?: { requireOwnership?: boolean },
  ): Promise<RunSnapshot | undefined> {
    // PostgreSQL 保存完整 UI Snapshot，不保存可重放 Runtime Event Log。
    const run = await this.findReadableRun(runId, userId, options?.requireOwnership);
    if (!run) return undefined;
    const message = run.messages.find((item) => item.id === run.assistantMessageId);
    const detail = this.mergeRunDetailProjection(run);
    const observability = runObservabilitySchema.safeParse(
      this.metadata(run.metadata).observability,
    );
    const pendingUserInputs = await this.prisma.pendingUserInput.findMany({
      where: { sessionId: run.sessionId },
      orderBy: { sequence: 'asc' },
    });
    return {
      runId: run.id,
      sessionId: run.sessionId,
      status: run.status,
      profile: {
        provider: run.provider,
        model: run.model,
        reasoningEffort: run.reasoningEffort as NonNullable<
          RunSnapshot['profile']
        >['reasoningEffort'],
        ...(run.reasoningFormat ? { reasoningFormat: run.reasoningFormat } : {}),
      },
      assistantMessageId: run.assistantMessageId,
      assistantContent: message?.content ?? '',
      blocks: detail?.blocks ?? [],
      executions: detail?.executions ?? [],
      sources: detail?.sources ?? [],
      toolCallCount: run.toolCallCount,
      lastEventSequence: Number(run.lastEventSequence),
      ...(detail?.context ? { context: detail.context } : {}),
      ...(detail?.plan ? { plan: detail.plan } : {}),
      ...(observability.success ? { observability: observability.data } : {}),
      ...(run.errorCode && run.errorDetail
        ? { error: { code: run.errorCode, detail: run.errorDetail } }
        : {}),
      createdAt: run.createdAt.toISOString(),
      ...(run.startedAt ? { startedAt: run.startedAt.toISOString() } : {}),
      ...(run.endedAt ? { endedAt: run.endedAt.toISOString() } : {}),
      pendingUserInputs: pendingUserInputs.map((input) => ({
        id: input.id,
        kind: input.kind,
        status: input.status,
        content: input.content,
        sequence: input.sequence,
      })),
    };
  }

  async detail(
    runId: string,
    userId: string,
  ): Promise<
    | {
        runId: string;
        messageId: string;
        schemaVersion: number;
        executions: ToolExecutionSnapshot[];
        sources: ResearchSourceSnapshot[];
        blocks: ChatProjectionSnapshot['blocks'];
        context?: RunContextDebug;
        plan?: ChatProjectionSnapshot['plan'];
      }
    | undefined
  > {
    const run = await this.findOwned(runId, userId);
    if (!run) return undefined;
    const detail = this.mergeRunDetailProjection(run);
    if (!detail) return undefined;
    return {
      runId: run.id,
      messageId: run.detail?.messageId ?? run.assistantMessageId,
      schemaVersion: run.detail?.schemaVersion ?? 1,
      executions: detail.executions,
      sources: detail.sources,
      blocks: detail.blocks,
      ...(detail.context ? { context: detail.context } : {}),
      ...(detail.plan ? { plan: detail.plan } : {}),
    };
  }

  // 从持久化 transcript 和 MessageAttachment 恢复供应商无关的模型消息。
  async loadTranscript(runId: string): Promise<ModelMessage[]> {
    const run = await this.prisma.agentRun.findUnique({ where: { id: runId } });
    if (!run) throw new Error('RUN_NOT_FOUND');
    const items = await this.prisma.modelTranscriptItem.findMany({
      where: {
        sessionId: run.sessionId,
        OR: [{ state: 'committed' }, { runId, state: 'active' }],
      },
      orderBy: { sequence: 'asc' },
    });
    if (!items.some((item) => item.runId === runId && item.kind === 'user')) {
      throw new Error('MODEL_TRANSCRIPT_INTEGRITY_ERROR');
    }
    const committed = items.filter((item) => item.state === 'committed');
    const messageIds = items
      .map((item) => item.messageId)
      .filter((id): id is string => Boolean(id));
    // 一次查询恢复附件关系，再按消息重建 canonical 图片和文件引用。
    // transcript 只保存 fileId，不保存供应商 URL 或图片字节。
    const attachments = this.prisma.messageAttachment
      ? await this.prisma.messageAttachment.findMany({
          where: { messageId: { in: messageIds } },
          include: { file: true },
          orderBy: { ordinal: 'asc' },
        })
      : [];
    const attachmentsByMessage = new Map<string, typeof attachments>();
    for (const attachment of attachments) {
      const current = attachmentsByMessage.get(attachment.messageId) ?? [];
      current.push(attachment);
      attachmentsByMessage.set(attachment.messageId, current);
    }
    const nativeReasoningItems = committed.filter(
      (item) =>
        item.kind === 'assistant' &&
        item.reasoning &&
        Array.isArray(item.toolCalls) &&
        item.toolCalls.length,
    );
    if (
      nativeReasoningItems.some(
        (item) => item.provider !== run.provider || item.reasoningFormat !== run.reasoningFormat,
      )
    ) {
      throw new Error('MODEL_TRANSCRIPT_INCOMPATIBLE');
    }
    this.assertCommittedTranscriptClosed(committed);
    return items.map((item): ModelMessage => {
      if (item.kind === 'user' || item.kind === 'clarification_response') {
        const fileAttachments = item.messageId
          ? (attachmentsByMessage.get(item.messageId) ?? [])
          : [];
        if (!fileAttachments.length) return { role: 'user', content: item.content ?? '' };
        const textFiles = fileAttachments.filter(
          (attachment) => attachment.file.fileKind !== 'image',
        );
        const images = fileAttachments.filter((attachment) => attachment.file.fileKind === 'image');
        // 按附件 ordinal 恢复图片和文本文件引用。
        return {
          role: 'user',
          content: [
            { type: 'text' as const, text: item.content ?? '' },
            ...images.map((attachment) => ({
              type: 'image_ref' as const,
              fileId: attachment.fileId,
              detail: 'auto' as const,
            })),
            ...textFiles.map((attachment) => ({
              // 只恢复文件身份和元数据；正文必须由文件工具按需读取。
              type: 'file_ref' as const,
              fileId: attachment.fileId,
              fileName: attachment.file.fileName,
              mediaType: attachment.file.mediaType,
              size: attachment.file.size,
              ...(attachment.file.lineCount != null
                ? { lineCount: attachment.file.lineCount }
                : {}),
              ...(attachment.file.pageCount != null
                ? { pageCount: attachment.file.pageCount }
                : {}),
            })),
          ],
        };
      }
      if (item.kind === 'tool_result') {
        const controlOutcome = this.readToolControlOutcome(item.metadata);
        return {
          role: 'tool',
          content: item.content ?? '',
          toolCallId: item.toolCallId ?? '',
          ...(controlOutcome ? { controlOutcome } : {}),
        };
      }
      return {
        role: 'assistant',
        content: item.content,
        ...(item.reasoning ? { reasoning: item.reasoning } : {}),
        ...(Array.isArray(item.toolCalls) ? { toolCalls: item.toolCalls as ModelToolCall[] } : {}),
      };
    });
  }

  private assertCommittedTranscriptClosed(
    items: Array<{ kind: string; toolCalls: Prisma.JsonValue | null; toolCallId: string | null }>,
  ): void {
    const calls = new Set<string>();
    const results = new Set<string>();
    for (const item of items) {
      if (item.kind === 'assistant' && Array.isArray(item.toolCalls)) {
        for (const call of item.toolCalls) {
          if (
            typeof call === 'object' &&
            call !== null &&
            'id' in call &&
            typeof call.id === 'string'
          )
            calls.add(call.id);
        }
      }
      if (item.kind === 'tool_result' && item.toolCallId) results.add(item.toolCallId);
    }
    if ([...results].some((id) => !calls.has(id)) || [...calls].some((id) => !results.has(id)))
      throw new Error('MODEL_TRANSCRIPT_INTEGRITY_ERROR');
  }

  async appendTranscriptItem(
    runId: string,
    message: ModelMessage,
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    if (message.role === 'system') return;
    await this.prisma.$transaction(async (tx) => {
      const run = await tx.agentRun.findUnique({ where: { id: runId } });
      if (!run || !ACTIVE_STATUSES.includes(run.status as (typeof ACTIVE_STATUSES)[number])) return;
      const latest = await tx.modelTranscriptItem.findFirst({
        where: { sessionId: run.sessionId },
        orderBy: { sequence: 'desc' },
      });
      const runLatest = await tx.modelTranscriptItem.findFirst({
        where: { runId },
        orderBy: { runSequence: 'desc' },
      });
      await tx.modelTranscriptItem.create({
        data: {
          id: crypto.randomUUID(),
          sessionId: run.sessionId,
          runId,
          messageId: message.role === 'assistant' ? run.assistantMessageId : null,
          sequence: (latest?.sequence ?? 0) + 1,
          runSequence: (runLatest?.runSequence ?? 0) + 1,
          kind: this.transcriptKind(message.role),
          state: 'active',
          content:
            typeof message.content === 'string' ? message.content : JSON.stringify(message.content),
          reasoning: message.role === 'assistant' ? message.reasoning : null,
          toolCalls:
            message.role === 'assistant' && message.toolCalls
              ? (message.toolCalls as unknown as Prisma.InputJsonValue)
              : undefined,
          toolCallId: message.role === 'tool' ? message.toolCallId : null,
          metadata: (metadata ??
            (message.role === 'tool' && message.controlOutcome
              ? { toolControlOutcome: message.controlOutcome }
              : undefined)) as Prisma.InputJsonValue | undefined,
          provider: run.provider,
          model: run.model,
          reasoningEffort: run.reasoningEffort,
          reasoningFormat: run.reasoningFormat,
        },
      });
    });
  }

  async appendTranscriptFact(
    runId: string,
    fact: Extract<AgentRuntimeEvent, { type: 'transcript.fact' }>['fact'],
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const run = await tx.agentRun.findUnique({ where: { id: runId } });
      if (!run || !ACTIVE_STATUSES.includes(run.status as (typeof ACTIVE_STATUSES)[number])) return;
      const [latest, runLatest] = await Promise.all([
        tx.modelTranscriptItem.findFirst({
          where: { sessionId: run.sessionId },
          orderBy: { sequence: 'desc' },
        }),
        tx.modelTranscriptItem.findFirst({
          where: { runId },
          orderBy: { runSequence: 'desc' },
        }),
      ]);
      await tx.modelTranscriptItem.create({
        data: {
          id: crypto.randomUUID(),
          sessionId: run.sessionId,
          runId,
          messageId: fact.kind === 'clarification_request' ? run.assistantMessageId : null,
          sequence: (latest?.sequence ?? 0) + 1,
          runSequence: (runLatest?.runSequence ?? 0) + 1,
          kind: fact.kind,
          state: 'active',
          content:
            fact.kind === 'clarification_request'
              ? this.clarificationRequestContent(fact.request)
              : fact.answer,
          metadata: {
            interruptId: fact.interruptId,
            roundId: fact.roundId,
            roundSequence: fact.roundSequence,
            ...(fact.kind === 'clarification_request' ? { request: fact.request } : {}),
          } as Prisma.InputJsonValue,
          provider: run.provider,
          model: run.model,
          reasoningEffort: run.reasoningEffort,
          reasoningFormat: run.reasoningFormat,
        },
      });
    });
  }

  private clarificationRequestContent(
    request: import('@harness/agent-protocol').ClarificationRequest,
  ): string {
    const options = request.options.length
      ? `\n可选项：\n${request.options.map((option) => `- ${option}`).join('\n')}`
      : '';
    return `我需要用户补充信息后才能继续：${request.question}${options}`;
  }

  private readToolControlOutcome(
    metadata: Prisma.JsonValue | null,
  ): Extract<ModelMessage, { role: 'tool' }>['controlOutcome'] | undefined {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return;
    const outcome = metadata.toolControlOutcome;
    return outcome === 'approved_by_user' ||
      outcome === 'rejected_by_user' ||
      outcome === 'rejected_by_policy'
      ? outcome
      : undefined;
  }

  // 使用数据库 CAS 抢占 queued Run 的执行权。
  async start(runId: string): Promise<boolean> {
    // 只有 queued 能获得执行权；queued cancel 与 start 竞争时最多一个 updateMany 成功。
    const now = new Date();
    const result = await this.prisma.agentRun.updateMany({
      where: { id: runId, status: 'queued' },
      data: {
        status: 'running',
        startedAt: now,
        heartbeatAt: now,
        ownerInstanceId: this.instanceId,
        version: { increment: 1 },
      },
    });
    return result.count === 1;
  }

  // 更新 Active Run 的 heartbeat，供失联检测判断执行是否仍存活。
  async heartbeat(runId: string): Promise<void> {
    await this.prisma.agentRun.updateMany({
      where: { id: runId, status: { in: [...ACTIVE_STATUSES] } },
      data: { heartbeatAt: new Date(), version: { increment: 1 } },
    });
  }

  // 创建一个 Model 或 Tool Step，并把它设为当前 Active Step。
  async createStep(input: {
    id: string;
    runId: string;
    sequence: number;
    kind: 'model' | 'tool';
    toolCallId?: string;
    toolName?: string;
    toolInput?: unknown;
  }): Promise<void> {
    await this.prisma.agentRunStep.create({
      data: {
        id: input.id,
        runId: input.runId,
        sequence: input.sequence,
        kind: input.kind,
        status: 'running',
        toolCallId: input.toolCallId,
        toolName: input.toolName,
        input:
          input.toolInput === undefined ? undefined : (input.toolInput as Prisma.InputJsonValue),
      },
    });
    await this.prisma.agentRun.update({
      where: { id: input.runId },
      data: { activeStepId: input.id, version: { increment: 1 } },
    });
  }

  // 完成 Step，保存结果或错误，并清除 Run 的当前 Active Step。
  async finishStep(
    runId: string,
    stepId: string,
    status: 'completed' | 'failed' | 'cancelled',
    output?: unknown,
    error?: { code: string; detail: string },
    metadata?: Record<string, unknown>,
  ): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.agentRunStep.update({
        where: { id: stepId },
        data: {
          status,
          endedAt: new Date(),
          output: output === undefined ? undefined : (output as Prisma.InputJsonValue),
          errorCode: error?.code,
          errorDetail: error?.detail,
          ...(metadata === undefined ? {} : { metadata: metadata as Prisma.InputJsonValue }),
        },
      }),
      this.prisma.agentRun.update({
        where: { id: runId },
        data: { activeStepId: null, version: { increment: 1 } },
      }),
    ]);
  }

  stageToolOutput(runId: string, execution: ToolExecutionSnapshot, uploads: RunUploads): void {
    this.projectionArchiver.stageToolOutput(runId, execution, uploads);
  }

  // 将当前 Projection 和事件水位批量写入 Assistant Draft Checkpoint。
  async flush(
    runId: string,
    assistantMessageId: string,
    projection: ChatProjectionSnapshot,
    lastEventSequence: number,
    draftVersion: number,
  ): Promise<boolean> {
    const content = projection.blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.content)
      .join('');
    const run = await this.prisma.agentRun.findUnique({
      where: { id: runId },
      select: { metadata: true, sessionId: true },
    });
    const trimmed = this.projectionArchiver.trimForCheckpoint({
      executions: projection.executions,
      sources: projection.sources,
      blocks: projection.blocks,
      ...(projection.plan ? { plan: projection.plan } : {}),
    });
    // Run 水位和 Assistant Draft 在同一事务更新，禁止出现 seq 已前进但 Blocks 仍是旧版本。
    return this.prisma.$transaction(async (tx) => {
      const message = await tx.message.findUnique({ where: { id: assistantMessageId } });
      const currentMetadata = this.metadata(message?.metadata);
      const currentDraftVersion =
        typeof currentMetadata.draftVersion === 'number' ? currentMetadata.draftVersion : 0;
      // 较晚完成的旧写请求不能覆盖更新的 Draft；sequence 也只允许单调前进。
      if (currentDraftVersion > draftVersion) return false;
      const updated = await tx.agentRun.updateMany({
        where: {
          id: runId,
          status: { in: [...ACTIVE_STATUSES] },
          lastEventSequence: { lte: BigInt(lastEventSequence) },
        },
        data: {
          toolCallCount: projection.toolCallCount,
          lastEventSequence: BigInt(lastEventSequence),
          heartbeatAt: new Date(),
          metadata: {
            ...this.metadata(run?.metadata),
            observability: projection.observability,
          } as Prisma.InputJsonValue,
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) return false;
      await this.upsertRunDetailRow(tx, {
        runId,
        messageId: assistantMessageId,
        sessionId: run?.sessionId ?? '',
        trimmed,
      });
      await tx.message.update({
        where: { id: assistantMessageId },
        data: {
          content,
          metadata: {
            model: projection.model,
            deliveryStatus: 'streaming',
            runId,
            draftVersion,
            lastEventSequence,
            agent: {
              toolCallCount: projection.toolCallCount,
              detailRef: runId,
            },
            ...(projection.plan ? { plan: projection.plan } : {}),
          } as Prisma.InputJsonValue,
        },
      });
      return true;
    }, RUN_CHECKPOINT_TRANSACTION_OPTIONS);
  }

  // 请求取消 Run；queued 直接终止，running 先进入 cancel_requested。
  async requestCancel(runId: string): Promise<AgentRunStatus> {
    // queued 尚未执行，可在事务内直接终止并更新 Draft；running 只能请求取消，由 Executor 收尾。
    const queued = await this.prisma.$transaction(async (tx) => {
      const run = await tx.agentRun.findFirst({ where: { id: runId, status: 'queued' } });
      if (!run) return false;
      const updated = await tx.agentRun.updateMany({
        where: { id: runId, status: 'queued' },
        data: {
          status: 'cancelled',
          errorCode: 'RUN_CANCELLED',
          errorDetail: '用户已取消本次运行。',
          endedAt: new Date(),
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) return false;
      const message = await tx.message.findUnique({ where: { id: run.assistantMessageId } });
      if (message) {
        const prior = this.metadata(message.metadata);
        await tx.message.update({
          where: { id: message.id },
          data: {
            metadata: {
              ...(typeof prior.model === 'string' ? { model: prior.model } : {}),
              deliveryStatus: 'cancelled',
              runId,
              ...(typeof prior.draftVersion === 'number'
                ? { draftVersion: prior.draftVersion }
                : {}),
              ...(typeof prior.lastEventSequence === 'number'
                ? { lastEventSequence: prior.lastEventSequence }
                : {}),
              agent:
                prior.agent && typeof prior.agent === 'object' && !Array.isArray(prior.agent)
                  ? {
                      toolCallCount:
                        typeof (prior.agent as Record<string, unknown>).toolCallCount === 'number'
                          ? ((prior.agent as Record<string, unknown>).toolCallCount as number)
                          : 0,
                      detailRef: runId,
                    }
                  : { toolCallCount: 0, detailRef: runId },
            } as Prisma.InputJsonValue,
          },
        });
      }
      await this.closeOrRollbackActiveTranscript(tx, {
        runId,
        sessionId: run.sessionId,
        assistantMessageId: run.assistantMessageId,
        status: 'cancelled',
        error: { code: 'RUN_CANCELLED', detail: '用户已取消本次运行。' },
        runProfile: {
          provider: run.provider,
          model: run.model,
          reasoningEffort: run.reasoningEffort,
          reasoningFormat: run.reasoningFormat,
        },
      });
      return true;
    });
    if (queued) return 'cancelled';
    const result = await this.prisma.agentRun.updateMany({
      where: { id: runId, status: 'running' },
      data: { status: 'cancel_requested', version: { increment: 1 } },
    });
    if (result.count === 1) return 'cancel_requested';
    const run = await this.prisma.agentRun.findUnique({ where: { id: runId } });
    return run?.status ?? 'failed';
  }

  // 使用状态 CAS 原子提交 Run 终态和最终 Assistant Snapshot。
  async terminal(input: {
    uploads?: RunUploads;
    runId: string;
    assistantMessageId: string;
    status: 'completed' | 'failed' | 'cancelled';
    projection: ChatProjectionSnapshot;
    lastEventSequence: number;
    draftVersion: number;
    context?: RunContextDebug;
    compactionState?: CompactionState;
    partialAssistantText?: string;
    error?: { code: string; detail: string };
  }): Promise<boolean> {
    const content = input.projection.blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.content)
      .join('');
    // 完成只能来自 running；一旦进入 cancel_requested，成功终态必须让位于 cancelled/failed。
    const allowedFrom = this.allowedFromStatuses(input.status);
    const runMetadata = await this.prisma.agentRun.findUnique({
      where: { id: input.runId },
      select: {
        metadata: true,
        sessionId: true,
        provider: true,
        model: true,
        reasoningEffort: true,
        reasoningFormat: true,
      },
    });
    const trimmed = await this.projectionArchiver.trimAndPersist({
      uploads: input.uploads,
      runId: input.runId,
      sessionId: runMetadata?.sessionId ?? '',
      projection: {
        executions: input.projection.executions,
        sources: input.projection.sources,
        blocks: input.projection.blocks,
        ...(input.context ? { context: this.compactContext(input.context) } : {}),
        ...(input.projection.plan ? { plan: input.projection.plan } : {}),
      },
    });
    // Terminal Run 状态和最终 Assistant Snapshot 原子提交，成功返回后才允许广播 terminal SSE。
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.agentRun.updateMany({
        where: {
          id: input.runId,
          status: { in: allowedFrom as AgentRunStatus[] },
          lastEventSequence: { lte: BigInt(input.lastEventSequence) },
        },
        data: {
          status: input.status,
          toolCallCount: input.projection.toolCallCount,
          lastEventSequence: BigInt(input.lastEventSequence),
          errorCode: input.error?.code,
          errorDetail: input.error?.detail,
          activeStepId: null,
          endedAt: new Date(),
          heartbeatAt: new Date(),
          metadata: {
            ...this.metadata(runMetadata?.metadata),
            observability: input.projection.observability,
          } as Prisma.InputJsonValue,
          version: { increment: 1 },
        },
      });
      if (updated.count !== 1) return false;
      await this.upsertRunDetailRow(tx, {
        runId: input.runId,
        messageId: input.assistantMessageId,
        sessionId: runMetadata?.sessionId ?? '',
        trimmed,
      });
      if (input.status === 'completed') {
        if (input.compactionState) {
          const run = await tx.agentRun.findUnique({
            where: { id: input.runId },
            select: { sessionId: true },
          });
          if (!run) throw new Error('RUN_NOT_FOUND_DURING_TERMINAL_COMMIT');
          await tx.contextCompactionState.upsert({
            where: { sessionId: run.sessionId },
            create: {
              id: crypto.randomUUID(),
              sessionId: run.sessionId,
              ...input.compactionState,
            },
            update: {
              summary: input.compactionState.summary,
              coveredMessageCount: input.compactionState.coveredMessageCount,
              coveredUnitCount: input.compactionState.coveredUnitCount ?? null,
              coveredThroughItemId: input.compactionState.coveredThroughItemId,
              version: input.compactionState.version,
              tokenCount: input.compactionState.tokenCount,
            },
          });
        }
        await tx.modelTranscriptItem.updateMany({
          where: { runId: input.runId, state: 'active' },
          data: { state: 'committed' },
        });
      } else {
        const profile =
          runMetadata ??
          (await tx.agentRun.findUnique({
            where: { id: input.runId },
            select: {
              sessionId: true,
              provider: true,
              model: true,
              reasoningEffort: true,
              reasoningFormat: true,
            },
          }));
        if (profile) {
          await this.closeOrRollbackActiveTranscript(tx, {
            runId: input.runId,
            sessionId: profile.sessionId,
            assistantMessageId: input.assistantMessageId,
            status: input.status,
            partialAssistantText: input.partialAssistantText,
            error: input.error,
            runProfile: {
              provider: profile.provider,
              model: profile.model,
              reasoningEffort: profile.reasoningEffort,
              reasoningFormat: profile.reasoningFormat,
            },
          });
        } else {
          await tx.modelTranscriptItem.deleteMany({
            where: { runId: input.runId, state: 'active' },
          });
        }
      }
      await tx.message.update({
        where: { id: input.assistantMessageId },
        data: {
          content,
          metadata: {
            model: input.projection.model,
            deliveryStatus: input.status,
            runId: input.runId,
            draftVersion: input.draftVersion,
            lastEventSequence: input.lastEventSequence,
            agent: {
              toolCallCount: input.projection.toolCallCount,
              detailRef: input.runId,
            },
            ...(input.error ? { error: input.error } : {}),
          } as Prisma.InputJsonValue,
        },
      });
      return true;
    }, RUN_CHECKPOINT_TRANSACTION_OPTIONS);
  }

  /**
   * 异常终态（cancelled / failed）时的 transcript 收敛：
   * - 零进展失败：直接回滚删除 active transcript，避免上下文超限/上游报错污染后续轮次。
   * - 所有 cancelled（含首字前/queued 取消）与有进展的 failed：补齐未闭合 tool_result 与尾部 assistant 占位后提交为 committed。
   */
  private async closeOrRollbackActiveTranscript(
    tx: Prisma.TransactionClient,
    input: {
      runId: string;
      sessionId: string;
      assistantMessageId: string;
      status: 'cancelled' | 'failed';
      partialAssistantText?: string;
      error?: { code: string; detail: string };
      runProfile: {
        provider: string;
        model: string;
        reasoningEffort: string;
        reasoningFormat: string | null;
      };
    },
  ): Promise<void> {
    const activeItems = await tx.modelTranscriptItem.findMany({
      where: { runId: input.runId, state: 'active' },
      orderBy: { runSequence: 'asc' },
    });
    if (!activeItems.length) return;

    const trimmedPartial = (input.partialAssistantText ?? '').trim();
    const hasProgress = activeItems.length > 1 || trimmedPartial.length > 0;

    if (input.status === 'failed' && !hasProgress) {
      await tx.modelTranscriptItem.deleteMany({
        where: { runId: input.runId, state: 'active' },
      });
      return;
    }

    const latestSessionItem = await tx.modelTranscriptItem.findFirst({
      where: { sessionId: input.sessionId },
      orderBy: { sequence: 'desc' },
      select: { sequence: true },
    });
    let nextSequence = (latestSessionItem?.sequence ?? 0) + 1;
    let nextRunSequence = (activeItems.at(-1)?.runSequence ?? 0) + 1;

    const finalItems: Array<{
      kind: string;
      toolCalls: Prisma.JsonValue | null;
      toolCallId: string | null;
    }> = activeItems.map((item) => ({
      kind: item.kind,
      toolCalls: item.toolCalls,
      toolCallId: item.toolCallId,
    }));

    const declaredCallIds: string[] = [];
    for (const item of activeItems) {
      if (item.kind === 'assistant' && Array.isArray(item.toolCalls)) {
        for (const call of item.toolCalls) {
          if (
            typeof call === 'object' &&
            call !== null &&
            'id' in call &&
            typeof call.id === 'string'
          ) {
            declaredCallIds.push(call.id);
          }
        }
      }
    }
    const existingResultIds = new Set(
      activeItems
        .filter((item) => item.kind === 'tool_result' && item.toolCallId)
        .map((item) => item.toolCallId!),
    );
    const reason = input.status === 'cancelled' ? 'run_cancelled' : 'run_failed';

    for (const callId of declaredCallIds) {
      if (existingResultIds.has(callId)) continue;
      await tx.modelTranscriptItem.create({
        data: {
          id: crypto.randomUUID(),
          sessionId: input.sessionId,
          runId: input.runId,
          messageId: null,
          sequence: nextSequence++,
          runSequence: nextRunSequence++,
          kind: 'tool_result',
          state: 'active',
          toolCallId: callId,
          content: JSON.stringify({
            ok: false,
            status: input.status,
            message:
              input.status === 'cancelled'
                ? '该工具调用在完成前已被用户中断，结果未提交。'
                : `该工具调用在完成前因运行失败中断（${input.error?.code ?? 'RUN_FAILED'}），结果未提交。`,
          }),
          metadata: {
            synthetic: true,
            reason,
          } as Prisma.InputJsonValue,
          provider: input.runProfile.provider,
          model: input.runProfile.model,
          reasoningEffort: input.runProfile.reasoningEffort,
          reasoningFormat: input.runProfile.reasoningFormat,
        },
      });
      finalItems.push({ kind: 'tool_result', toolCalls: null, toolCallId: callId });
    }

    const errorSuffix = input.error?.code ? `（${input.error.code}）` : '';
    const lastKind = finalItems.at(-1)?.kind;
    if (trimmedPartial) {
      const closingContent =
        input.status === 'cancelled'
          ? `${trimmedPartial}\n\n[以上回答已被用户中断]`
          : `${trimmedPartial}\n\n[以上回答因运行错误中断${errorSuffix}]`;
      await tx.modelTranscriptItem.create({
        data: {
          id: crypto.randomUUID(),
          sessionId: input.sessionId,
          runId: input.runId,
          messageId: input.assistantMessageId,
          sequence: nextSequence++,
          runSequence: nextRunSequence++,
          kind: 'assistant',
          state: 'active',
          content: closingContent,
          reasoning: null,
          metadata: {
            synthetic: true,
            partial: true,
            reason,
          } as Prisma.InputJsonValue,
          provider: input.runProfile.provider,
          model: input.runProfile.model,
          reasoningEffort: input.runProfile.reasoningEffort,
          reasoningFormat: input.runProfile.reasoningFormat,
        },
      });
      finalItems.push({ kind: 'assistant', toolCalls: null, toolCallId: null });
    } else if (lastKind !== 'assistant' && lastKind !== 'clarification_request') {
      const closingContent =
        input.status === 'cancelled'
          ? hasProgress
            ? '[本轮运行已被用户中断]'
            : '[本轮回答已被用户取消]'
          : `[本轮运行因错误中断${errorSuffix}]`;
      await tx.modelTranscriptItem.create({
        data: {
          id: crypto.randomUUID(),
          sessionId: input.sessionId,
          runId: input.runId,
          messageId: input.assistantMessageId,
          sequence: nextSequence++,
          runSequence: nextRunSequence++,
          kind: 'assistant',
          state: 'active',
          content: closingContent,
          reasoning: null,
          metadata: {
            synthetic: true,
            reason,
          } as Prisma.InputJsonValue,
          provider: input.runProfile.provider,
          model: input.runProfile.model,
          reasoningEffort: input.runProfile.reasoningEffort,
          reasoningFormat: input.runProfile.reasoningFormat,
        },
      });
      finalItems.push({ kind: 'assistant', toolCalls: null, toolCallId: null });
    }

    this.assertCommittedTranscriptClosed(finalItems);
    await tx.modelTranscriptItem.updateMany({
      where: { runId: input.runId, state: 'active' },
      data: { state: 'committed' },
    });
  }

  private transcriptKind(role: ModelMessage['role']): 'assistant' | 'user' | 'tool_result' {
    if (role === 'assistant') return 'assistant';
    if (role === 'user') return 'user';
    return 'tool_result';
  }

  private async upsertRunDetailRow(
    tx: Prisma.TransactionClient,
    input: {
      runId?: string;
      messageId: string;
      sessionId: string;
      trimmed: RunProjectionInput;
    },
  ): Promise<void> {
    if (!input.sessionId) throw new Error('RUN_DETAIL_SESSION_MISSING');
    const trimmed = input.trimmed;
    const data = {
      schemaVersion: 1,
      researchProjection: assistantResearchProjectionSchema.parse({
        executions: trimmed.executions,
        sources: trimmed.sources,
        blocks: trimmed.blocks,
        ...(trimmed.context ? { context: trimmed.context } : {}),
        ...(trimmed.plan ? { plan: trimmed.plan } : {}),
      }) as Prisma.InputJsonValue,
    };
    if (input.runId) {
      await tx.agentRunDetail.upsert({
        where: { runId: input.runId },
        create: {
          id: crypto.randomUUID(),
          runId: input.runId,
          messageId: input.messageId,
          sessionId: input.sessionId,
          ...data,
        },
        update: data,
      });
      return;
    }
    await tx.agentRunDetail.upsert({
      where: { messageId: input.messageId },
      create: {
        id: crypto.randomUUID(),
        messageId: input.messageId,
        sessionId: input.sessionId,
        ...data,
      },
      update: data,
    });
  }

  private compactContext(context: RunContextDebug): RunContextDebug {
    return {
      version: context.version,
      roundSequence: context.roundSequence,
      attempt: context.attempt,
      estimatedInputTokens: context.estimatedInputTokens,
      promptBudget: context.promptBudget,
      compactionTriggered: context.compactionTriggered,
      finalResponseOnly: context.finalResponseOnly,
      messages: [],
      tools: [],
      ...(context.mcp ? { mcp: context.mcp } : {}),
    };
  }

  // 迁移完成前：AgentRunDetail 缺失或 executions 为空时，从 Message.metadata 回填（与 docs/39 阶段一一致）。
  private mergeRunDetailProjection(run: {
    assistantMessageId: string;
    toolCallCount: number;
    detail?: { researchProjection: Prisma.JsonValue } | null;
    messages: Array<{ id: string; metadata: Prisma.JsonValue }>;
  }):
    | {
        executions: ToolExecutionSnapshot[];
        sources: ResearchSourceSnapshot[];
        blocks: ChatProjectionSnapshot['blocks'];
        context?: RunContextDebug;
        plan?: ChatProjectionSnapshot['plan'];
      }
    | undefined {
    let projection = this.researchProjection(run.detail?.researchProjection);
    const assistantMessage =
      run.messages.find((item) => item.id === run.assistantMessageId) ?? run.messages[0];
    const legacy = assistantMessage
      ? extractProjectionFromMetadata(this.metadata(assistantMessage.metadata))
      : undefined;
    const legacyHasData = Boolean(
      legacy &&
        (legacy.executions.length || legacy.sources.length || legacy.blocks.length),
    );
    const detailMissingExecutions =
      run.toolCallCount > 0 && !projection?.executions.length && legacy?.executions.length;
    if (legacyHasData && (!projection || detailMissingExecutions)) {
      projection = {
        executions: legacy!.executions,
        sources: legacy!.sources.length ? legacy!.sources : (projection?.sources ?? []),
        blocks: legacy!.blocks.length ? legacy!.blocks : (projection?.blocks ?? []),
        ...(projection?.context ?? legacy!.context
          ? { context: (projection?.context ?? legacy!.context) as RunContextDebug }
          : {}),
        ...(projection?.plan ?? legacy!.plan
          ? { plan: (projection?.plan ?? legacy!.plan) as ChatProjectionSnapshot['plan'] }
          : {}),
      };
    }
    if (!projection) return undefined;
    if (
      !projection.executions.length &&
      !projection.sources.length &&
      !projection.blocks.length &&
      !projection.context &&
      !projection.plan
    ) {
      return undefined;
    }
    return projection;
  }

  private researchProjection(value: Prisma.JsonValue | null | undefined):
    | {
        executions: ToolExecutionSnapshot[];
        sources: ResearchSourceSnapshot[];
        blocks: ChatProjectionSnapshot['blocks'];
        context?: RunContextDebug;
        plan?: ChatProjectionSnapshot['plan'];
      }
    | undefined {
    const parsed = assistantResearchProjectionSchema.safeParse(value);
    return parsed.success ? parsed.data : undefined;
  }

  private allowedFromStatuses(status: 'completed' | 'failed' | 'cancelled'): AgentRunStatus[] {
    if (status === 'completed') return ['running'];
    if (status === 'cancelled') return ['cancel_requested'];
    return ['running', 'cancel_requested'];
  }

  // 将 Prisma JSON 值安全转换为普通对象，供 metadata 合并使用。
  private metadata(value: Prisma.JsonValue | undefined): Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  /** Load recent persisted widgets in this session for extension-controlled cross-turn reuse. */
  async loadSessionWidgets(sessionId: string): Promise<MessageWidget[]> {
    const runs = await this.prisma.agentRun.findMany({
      where: { sessionId, status: 'completed' },
      orderBy: { createdAt: 'desc' },
      take: 6,
      select: {
        assistantMessageId: true,
        toolCallCount: true,
        detail: { select: { researchProjection: true } },
        messages: {
          where: { role: 'assistant' },
          select: { id: true, metadata: true },
        },
      },
    });
    const widgets: MessageWidget[] = [];
    for (const run of [...runs].reverse()) {
      const projection = this.mergeRunDetailProjection(run);
      for (const block of projection?.blocks ?? []) {
        if (block.type === 'tool_activity' && Array.isArray(block.widgets)) {
          widgets.push(...block.widgets);
        }
      }
    }
    return widgets;
  }
}
