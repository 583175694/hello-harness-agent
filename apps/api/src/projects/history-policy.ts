import {
  BadRequestException,
  ConflictException,
  Controller,
  Get,
  Patch,
  Body,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { updateRetrievalSettingsSchema } from '@harness/agent-protocol';
import type { Prisma } from '@prisma/client';
import { CurrentUser } from '../auth/current-user.decorator';
import type { RequestUser } from '../auth/auth.types';
import { MemoryConfigService } from '../memory/memory.config';
import { PrismaService } from '../database/prisma.service';

export const searchBudgetMs = 600;
export const revoked = () => new ConflictException('记忆范围或参考来源已变化，请重新提问。');
export type Policy = Awaited<ReturnType<HistoryPolicy['resolve']>>;
export function sourcesFor(p: Policy): Prisma.SessionWhereInput {
  const active = { userId: p.userId, moveId: null, removingAt: null, id: { not: p.sessionId } };
  const project = { userId: p.userId, deletingAt: null };
  if (p.historyScope === 'same_project' && p.projectId)
    return {
      ...active,
      projectId: p.projectId,
      project: { ...project, memoryMode: 'project_only' },
    };
  if (p.historyScope === 'default_pool')
    return {
      ...active,
      OR: [{ projectId: null }, { project: { ...project, memoryMode: 'default' } }],
    };
  return { id: { in: [] } };
}

@Injectable()
export class HistoryPolicy {
  constructor(
    @Inject(PrismaService) readonly db: PrismaService,
    @Inject(MemoryConfigService) private memoryConfig: MemoryConfigService,
    @Inject(ConfigService) private config: ConfigService,
  ) {}
  // Bound candidate scans in PostgreSQL as well as the caller. Never change a pooled
  // connection's session defaults or apply the search timeout to revocation checks.
  async bounded<T>(deadline: number, query: (tx: Prisma.TransactionClient) => Promise<T>) {
    return this.db.$transaction(
      async (tx) => {
        const remaining = deadline - Date.now();
        if (remaining <= 0) throw new Error('History search deadline exceeded');
        await tx.$queryRaw`SELECT set_config('statement_timeout', ${String(remaining)}, true)`;
        return query(tx);
      },
      { maxWait: Math.max(1, deadline - Date.now()), timeout: searchBudgetMs },
    );
  }
  async settings(userId: string) {
    const [row, memory] = await Promise.all([
      this.db.retrievalSettings.findUnique({ where: { userId } }),
      this.db.userMemorySettings.findUnique({ where: { userId } }),
    ]);
    return {
      historyEnabled: row?.historyEnabled ?? true,
      attachmentEnabled: row?.attachmentEnabled ?? true,
      settingsVersion: row?.settingsVersion ?? 1,
      historyAvailable: this.config.get('HISTORY_RETRIEVAL_ENABLED') !== 'false',
      attachmentAvailable: this.config.get('ATTACHMENT_RETRIEVAL_ENABLED') !== 'false',
      memoryAvailable: this.memoryConfig.readEnabled && (memory?.allowAgentWrite ?? true),
    };
  }
  async resolve(userId: string, sessionId: string) {
    const [s, settings] = await Promise.all([
      this.db.session.findFirst({
        where: { userId, id: sessionId, moveId: null, removingAt: null },
        select: {
          projectId: true,
          scopeVersion: true,
          project: {
            select: {
              userId: true,
              deletingAt: true,
              policyVersion: true,
              memoryMode: true,
              useUserMemory: true,
            },
          },
        },
      }),
      this.settings(userId),
    ]);
    if (!s || (s.projectId && (!s.project || s.project.userId !== userId || s.project.deletingAt)))
      throw new NotFoundException();
    const mode = s.project ? (s.project.memoryMode ?? 'legacy') : 'ordinary';
    const historyScope =
      !settings.historyEnabled || !settings.historyAvailable
        ? 'none'
        : mode === 'project_only'
          ? 'same_project'
          : mode === 'ordinary' || mode === 'default'
            ? 'default_pool'
            : 'none';
    return {
      userId,
      sessionId,
      projectId: s.projectId,
      mode,
      scopeVersion: s.scopeVersion,
      policyVersion: s.project?.policyVersion ?? settings.settingsVersion,
      settingsVersion: settings.settingsVersion,
      historyScope,
      allowUserMemory:
        settings.memoryAvailable &&
        (mode === 'ordinary' ||
          mode === 'default' ||
          (mode === 'legacy' && !!s.project?.useUserMemory)),
      allowAttachmentText:
        historyScope !== 'none' && settings.attachmentEnabled && settings.attachmentAvailable,
    };
  }
}
@Controller('api/agent/retrieval-settings')
export class RetrievalSettingsController {
  constructor(@Inject(HistoryPolicy) private policy: HistoryPolicy) {}
  @Get() get(@CurrentUser() u: RequestUser) {
    return this.policy.settings(u.id);
  }
  @Patch() async update(@CurrentUser() u: RequestUser, @Body() body: unknown) {
    const parsed = updateRetrievalSettingsSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException('请检查历史引用设置。');
    const { settingsVersion, ...data } = parsed.data;
    const userId = u.id;
    await this.policy.db.$transaction(async (tx) => {
      await tx.retrievalSettings.upsert({ where: { userId }, create: { userId }, update: {} });
      if (
        !(
          await tx.retrievalSettings.updateMany({
            where: { userId, settingsVersion },
            data: { ...data, settingsVersion: { increment: 1 } },
          })
        ).count
      )
        throw revoked();
    });
    return this.policy.settings(userId);
  }
}
