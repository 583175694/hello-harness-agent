import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { MemoryConfigService } from '../memory/memory.config';
import { MemoryEmbeddingService } from '../memory/memory.embedding.service';
import { PGVECTOR_COLUMN_DIMENSIONS } from '../memory/memory.constants';
import { vectorLiteral } from '../memory/memory.utils';
import { queryEmbedding, type QueryEmbeddingCache } from '../memory/query-embedding';
import { HistoryPolicy, type Policy, sourcesFor } from './history-policy';

const hash = (content: string) => createHash('sha256').update(content).digest('hex');
// A question can be almost identical to the query without containing its answer.
// Use this as a ranking hint only. Mixed statements/questions remain eligible.
export function likelyQuestion(content: string) {
  const text = content.trim();
  return (
    /^(?:请(?:你|帮我)?|帮我|麻烦|please\b|could you\b|can you\b)/iu.test(text) ||
    /[?？]$/u.test(text) ||
    (/^[^，,。；;\n]{1,48}$/u.test(text) &&
      /哪|什么|多少|怎么|如何|为何|谁|是否|[吗呢]$|^(?:what|where|who|when|why|how)\b/iu.test(text))
  );
}
const select = {
  id: true,
  sessionId: true,
  content: true,
  createdAt: true,
  session: {
    select: {
      title: true,
      scopeVersion: true,
      project: { select: { name: true, policyVersion: true } },
    },
  },
  projectEmbedding: {
    select: {
      projectId: true,
      scopeVersion: true,
      contentHash: true,
      model: true,
      dimensions: true,
    },
  },
} as const;
type Row = Prisma.MessageGetPayload<{ select: typeof select }>;
export type ProjectHit = { message: Row; similarity: number | null };

@Injectable()
export class ProjectMessageSearch {
  private readonly active = new Set<string>();
  constructor(
    @Inject(HistoryPolicy) private readonly policy: HistoryPolicy,
    @Inject(MemoryConfigService) private readonly config: MemoryConfigService,
    @Inject(MemoryEmbeddingService) private readonly embedding: MemoryEmbeddingService,
    @Inject(ConfigService) private readonly env: ConfigService,
  ) {}

  private get enabled() {
    return (
      this.env.get('HISTORY_RETRIEVAL_ENABLED') !== 'false' &&
      this.config.embeddingDimensions === PGVECTOR_COLUMN_DIMENSIONS &&
      this.config.resolveEmbeddingMode() === 'gateway' &&
      !!this.config.embeddingApiKey &&
      !!this.config.embeddingBaseUrl
    );
  }

  private valid(row: Row, projectId: string) {
    const entry = row.projectEmbedding;
    return (
      entry?.projectId === projectId &&
      entry.scopeVersion === row.session.scopeVersion &&
      entry.model === this.config.embeddingModel &&
      entry.dimensions === this.config.embeddingDimensions &&
      entry.contentHash === hash(row.content)
    );
  }

  // Hand off the same Map even if Runtime starts before the indexing DB checks finish.
  private readonly startingRuns = new Map<
    string,
    { cache: QueryEmbeddingCache; timer: NodeJS.Timeout }
  >();

  takeRunCache(runId: string): QueryEmbeddingCache {
    const entry = this.startingRuns.get(runId);
    if (!entry) return new Map();
    clearTimeout(entry.timer);
    this.startingRuns.delete(runId);
    return entry.cache;
  }

  // Best effort after commit. Missing entries can be retried from the recent window.
  schedule(userId: string, projectId: string, messageId: string, runId?: string) {
    if (!this.enabled || this.active.has(messageId) || this.active.size >= 4) return;
    this.active.add(messageId);
    const cache: QueryEmbeddingCache = new Map();
    if (runId) {
      // A cancelled Run might never reach Runtime.
      const timer = setTimeout(() => this.startingRuns.delete(runId), 60_000).unref();
      this.startingRuns.set(runId, { cache, timer });
    }
    void this.index(userId, projectId, messageId, cache, runId)
      .catch(() =>
        Logger.warn('项目消息向量生成失败，将在后续查询时重试', ProjectMessageSearch.name),
      )
      .finally(() => this.active.delete(messageId));
  }

  private async index(
    userId: string,
    projectId: string,
    id: string,
    cache: QueryEmbeddingCache,
    runId?: string,
  ) {
    const where: Prisma.MessageWhereInput = {
      userId,
      id,
      role: 'user',
      kind: 'user_message',
      session: {
        userId,
        projectId,
        moveId: null,
        removingAt: null,
        project: { userId, deletingAt: null, memoryMode: { in: ['default', 'project_only'] } },
      },
    };
    const db = this.policy.db;
    const row = await db.message.findFirst({ where, select });
    if (!row?.content.trim() || this.valid(row, projectId)) return;
    const p = await this.policy.resolve(userId, row.sessionId);
    if (
      p.historyScope === 'none' ||
      p.projectId !== projectId ||
      p.policyVersion !== row.session.project?.policyVersion ||
      p.scopeVersion !== row.session.scopeVersion ||
      !this.enabled
    )
      return;
    const model = this.config.embeddingModel;
    const dimensions = this.config.embeddingDimensions;
    const text = row.content.trim().slice(0, 2000);
    const usage = { userId, sessionId: row.sessionId, runId };
    const embedding = runId
      ? await queryEmbedding(this.embedding, this.config, text, usage, cache)
      : await this.embedding.embedText(text, { usageContext: usage });
    if (embedding.length !== dimensions || !embedding.every(Number.isFinite) || !this.enabled)
      return;
    const live = await this.policy.resolve(userId, row.sessionId);
    if (
      live.historyScope === 'none' ||
      live.projectId !== projectId ||
      live.scopeVersion !== p.scopeVersion ||
      live.policyVersion !== p.policyVersion ||
      live.settingsVersion !== p.settingsVersion ||
      this.config.embeddingModel !== model ||
      this.config.embeddingDimensions !== dimensions
    )
      return;
    await db.$transaction(async (tx) => {
      // Same lock order as session moves. A concurrent writer sees the last committed prune.
      await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId} FOR UPDATE`;
      const current = await tx.message.findFirst({
        where,
        select: { content: true, session: { select: { scopeVersion: true } } },
      });
      if (current?.content !== row.content || current.session.scopeVersion !== p.scopeVersion)
        return;
      await tx.$executeRaw`
        INSERT INTO project_message_embeddings
          (message_id, project_id, scope_version, content_hash, model, dimensions, embedding)
        VALUES (${id}, ${projectId}, ${p.scopeVersion}, ${hash(row.content)}, ${model},
                ${dimensions}, ${vectorLiteral(embedding)}::vector)
        ON CONFLICT (message_id) DO UPDATE SET
          project_id = EXCLUDED.project_id, scope_version = EXCLUDED.scope_version,
          content_hash = EXCLUDED.content_hash, model = EXCLUDED.model,
          dimensions = EXCLUDED.dimensions, embedding = EXCLUDED.embedding`;
      await tx.$executeRaw`SELECT prune_project_embeddings(${projectId})`;
    });
  }

  async find(
    p: Policy,
    query: string,
    name: string | undefined,
    cache: QueryEmbeddingCache,
    runId: string,
    deadline: number,
    onRecent?: (hits: ProjectHit[]) => void,
  ): Promise<ProjectHit[]> {
    if (!p.projectId || p.historyScope === 'none') return [];
    const projectId = p.projectId;
    const rows = await this.policy.bounded(deadline, (tx) =>
      tx.message.findMany({
        where: {
          userId: p.userId,
          role: 'user',
          kind: 'user_message',
          session: {
            AND: [
              sourcesFor(p),
              { projectId: p.projectId },
              ...(name
                ? [{ project: { name: { equals: name, mode: 'insensitive' as const } } }]
                : []),
            ],
          },
        },
        select,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 100,
      }),
    );
    if (!rows.length || Date.now() >= deadline) return [];
    const live = await this.policy.resolve(p.userId, p.sessionId);
    if (
      live.projectId !== p.projectId ||
      live.historyScope !== p.historyScope ||
      live.policyVersion !== p.policyVersion ||
      live.scopeVersion !== p.scopeVersion ||
      live.settingsVersion !== p.settingsVersion ||
      Date.now() >= deadline
    )
      return [];
    const ready = new Map<string, Row>();
    const eligible = rows.filter((m) => m.content.trim() && m.content.trim() !== query.trim());
    // Keep a small, authorized continuity window even after indexing completes.
    // A slow or unavailable embedding gateway must not erase it.
    const recent = eligible
      .filter((m) => !likelyQuestion(m.content))
      .slice(0, 2)
      .map((message) => ({ message, similarity: null }));
    onRecent?.(recent);
    if (!this.enabled) return recent;
    let scheduled = 0;
    for (const message of eligible) {
      if (this.valid(message, projectId)) ready.set(message.id, message);
      else if (scheduled < 2) {
        scheduled++;
        this.schedule(p.userId, p.projectId, message.id);
      }
    }
    if (!ready.size || Date.now() >= deadline) return recent;
    try {
      const v = await queryEmbedding(
        this.embedding,
        this.config,
        query,
        {
          userId: p.userId,
          sessionId: p.sessionId,
          runId,
        },
        cache,
      );
      if (Date.now() >= deadline) return recent;
      const candidates = Prisma.join(
        [...ready.values()].map(
          (row) =>
            Prisma.sql`(${row.id}, ${row.projectEmbedding!.contentHash}, ${row.session.scopeVersion}::int)`,
        ),
      );
      const hits = await this.policy.bounded(
        deadline,
        (tx) =>
          tx.$queryRaw<{ id: string; similarity: number }[]>`
          SELECT id, similarity FROM (
            SELECT e.message_id AS id, 1 - (e.embedding <=> ${vectorLiteral(v)}::vector) AS similarity
            FROM project_message_embeddings e
            JOIN (VALUES ${candidates}) AS allowed(id, hash, version)
              ON e.message_id = allowed.id AND e.content_hash = allowed.hash AND e.scope_version = allowed.version
            WHERE e.project_id = ${projectId} AND e.model = ${this.config.embeddingModel}
              AND e.dimensions = ${this.config.embeddingDimensions}
          ) scores
          WHERE similarity > 0
          ORDER BY similarity DESC, id DESC LIMIT 12`,
      );
      const ranked = hits.map(({ id, similarity }) => ({ message: ready.get(id)!, similarity }));
      const statements = ranked.filter((h) => !likelyQuestion(h.message.content));
      const best = statements[0]?.similarity ?? 0;
      // Compare statements with each other, never with the score of a repeated question.
      const relevant = statements.filter((h) => h.similarity >= best - 0.1).slice(0, 3);
      const questions = ranked.filter((h) => likelyQuestion(h.message.content)).slice(0, 1);
      // A strong match can be an earlier request, so never let its score evict
      // the continuity window. Keep the scored copy when the two paths overlap.
      const selected = new Set(relevant.map((h) => h.message.id));
      return [...relevant, ...recent.filter((h) => !selected.has(h.message.id)), ...questions];
    } catch (error) {
      this.embedding.logQueryEmbedFailure(error);
      return recent;
    }
  }
}
