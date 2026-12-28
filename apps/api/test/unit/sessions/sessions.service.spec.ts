import { describe, expect, it, vi } from 'vitest';

import { SessionsService } from '../../../src/sessions/sessions.service';
import { PrismaService } from '../../../src/database/prisma.service';
import { SessionTitleService } from '../../../src/sessions/session-title.service';
import { RunRepository } from '../../../src/runs/run.repository';
import { PendingUserInputService } from '../../../src/runs/pending-user-input.service';
import { FileStorage } from '../../../src/file-storage/file-storage';

function message(id: string, createdAt: Date, role: 'user' | 'assistant' = 'user') {
  return {
    id,
    sessionId: 'session-1',
    userId: 'user-1',
    role,
    kind: role === 'user' ? 'user_message' : 'assistant_delivery',
    content: id,
    metadata: {},
    runId: null,
    createdAt,
    attachments: [],
  };
}

function session(messages: ReturnType<typeof message>[]) {
  return {
    id: 'session-1',
    userId: 'user-1',
    title: '测试会话',
    isPinned: false,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    messages,
    runs: [],
    artifactSeries: [],
  };
}

describe('SessionsService pagination', () => {
  it('returns the newest page and a stable message cursor', async () => {
    const first = new Date('2026-01-01T00:00:00.000Z');
    const messages = [
      message('m3', new Date('2026-01-01T00:00:01.000Z')),
      {
        ...message('m2', first, 'assistant'),
        metadata: {
          blocks: [{
            type: 'artifact', operation: 'restore', artifactId: 'restored-3', fileId: 'file-3',
            fileName: 'report.md', fileKind: 'markdown', mediaType: 'text/markdown',
            status: 'ready', size: 12, createdAt: first.toISOString(),
          }],
        },
      },
      message('m1', first),
    ];
    const prisma = {
      message: { findFirst: vi.fn() },
      agentRunDetail: { findMany: vi.fn().mockResolvedValue([]) },
      session: { findFirst: vi.fn().mockResolvedValue(session(messages)) },
    };
    const pendingInputs = { list: vi.fn().mockResolvedValue([]) };
    const service = new SessionsService(
      prisma as unknown as PrismaService,
      {} as SessionTitleService,
      {} as never,
      {} as RunRepository,
      pendingInputs as unknown as PendingUserInputService,
      {} as FileStorage,
      { deletePrefix: vi.fn().mockResolvedValue(undefined) } as never,
    );

    const result = await service.detail('user-1', 'session-1', { limit: 2 });

    expect(result.session.messages.map((item) => item.id)).toEqual(['m2', 'm3']);
    expect(result.session.messages[0]?.metadata).toMatchObject({
      blocks: [{ id: 'artifact-restored-3', artifactId: 'restored-3' }],
    });
    expect(result.session.pagination).toEqual({
      limit: 2,
      hasMore: true,
      nextBefore: 'm2',
    });
  });

  it('uses a message-id cursor to fetch older messages without skipping same-timestamp rows', async () => {
    const cursorTime = new Date('2026-01-01T00:00:00.000Z');
    const older = message('m1', cursorTime);
    const cursor = message('m2', cursorTime);
    const prisma = {
      message: { findFirst: vi.fn().mockResolvedValue({ id: cursor.id, createdAt: cursor.createdAt }) },
      agentRunDetail: { findMany: vi.fn().mockResolvedValue([]) },
      session: { findFirst: vi.fn().mockResolvedValue(session([older])) },
    };
    const pendingInputs = { list: vi.fn().mockResolvedValue([]) };
    const service = new SessionsService(
      prisma as unknown as PrismaService,
      {} as SessionTitleService,
      {} as never,
      {} as RunRepository,
      pendingInputs as unknown as PendingUserInputService,
      {} as FileStorage,
      { deletePrefix: vi.fn().mockResolvedValue(undefined) } as never,
    );

    const result = await service.detail('user-1', 'session-1', { limit: 2, before: 'm2' });

    expect(result.session.messages.map((item) => item.id)).toEqual(['m1']);
    expect(prisma.session.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          messages: expect.objectContaining({
            where: {
              sessionId: 'session-1',
              OR: [
                { createdAt: { lt: cursorTime } },
                { createdAt: cursorTime, id: { lt: 'm2' } },
              ],
            },
          }),
        }),
      }),
    );
  });

  it('projects large assistant metadata to lightweight session fields', async () => {
    const assistant = message('assistant-1', new Date('2026-01-01T00:00:01.000Z'), 'assistant');
    Object.assign(assistant, { runId: 'run-1' });
    assistant.metadata = {
      model: 'test-model',
      deliveryStatus: 'completed',
      blocks: Array.from({ length: 100 }, () => ({ type: 'text', content: 'large' })),
      agent: {
        toolCallCount: 3,
        detailRef: 'run-1',
        executions: [{ toolCallId: 'call-1' }],
        sources: [{ title: 'large source' }],
      },
      context: { roundSequence: 1 },
    };
    const prisma = {
      message: { findFirst: vi.fn() },
      agentRunDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            messageId: 'assistant-1',
            runId: 'run-1',
            researchProjection: {
              executions: [{ toolCallId: 'call-1' }],
              sources: [{ title: 'large source' }],
              blocks: [
                {
                  id: 'reasoning-1',
                  type: 'reasoning',
                  roundId: 'round-1',
                  roundSequence: 1,
                  blockSequence: 0,
                  content: 'thinking',
                },
                {
                  id: 'tool-1',
                  type: 'tool_activity',
                  toolCallId: 'call-1',
                  toolName: 'web_search',
                  status: 'completed',
                  title: '网页检索',
                  startedAt: '2026-01-01T00:00:00.000Z',
                  completedAt: '2026-01-01T00:00:01.000Z',
                },
              ],
            },
          },
        ]),
      },
      session: { findFirst: vi.fn().mockResolvedValue(session([assistant])) },
    };
    const pendingInputs = { list: vi.fn().mockResolvedValue([]) };
    const service = new SessionsService(
      prisma as unknown as PrismaService,
      {} as SessionTitleService,
      {} as never,
      {} as RunRepository,
      pendingInputs as unknown as PendingUserInputService,
      {} as FileStorage,
      { deletePrefix: vi.fn().mockResolvedValue(undefined) } as never,
    );

    const result = await service.detail('user-1', 'session-1', { limit: 100 });

    expect(result.session.messages[0]?.metadata).toEqual({
      model: 'test-model',
      deliveryStatus: 'completed',
      context: { roundSequence: 1 },
      agent: { toolCallCount: 3, executions: [], sources: [], detailRef: 'run-1' },
      blocks: [
        expect.objectContaining({ type: 'reasoning', id: 'reasoning-1' }),
        expect.objectContaining({ type: 'tool_activity', toolCallId: 'call-1' }),
      ],
    });
  });

  it('projects lightweight sourceSummaries without snippets or passages when researchProjection has valid sources', async () => {
    const assistant = message('assistant-1', new Date('2026-01-01T00:00:01.000Z'), 'assistant');
    Object.assign(assistant, { runId: 'run-src' });
    assistant.metadata = {
      model: 'test-model',
      deliveryStatus: 'completed',
      agent: {
        toolCallCount: 2,
        detailRef: 'run-src',
        executions: [],
        sources: [],
      },
    };
    const prisma = {
      message: { findFirst: vi.fn() },
      agentRunDetail: {
        findMany: vi.fn().mockResolvedValue([
          {
            messageId: 'assistant-1',
            runId: 'run-src',
            researchProjection: {
              executions: [],
              sources: [
                {
                  kind: 'clue',
                  id: 'R1',
                  title: '报告大厅',
                  url: 'https://www.chinabgao.com/report/1.html',
                  domain: 'chinabgao.com',
                  snippet: '很长的搜索摘要不应出现在首屏会话响应里',
                  used: false,
                  provider: 'bocha',
                  provenance: 'search_clue',
                  retrievedAt: '2026-10-11T00:00:00.000Z',
                  toolCallIds: ['call-1'],
                },
                {
                  kind: 'fetched',
                  id: 'F1',
                  title: '中研网',
                  finalUrl: 'https://www.askci.com/news/2.html',
                  requestedUrl: 'https://www.askci.com/news/2.html',
                  normalizedUrl: 'https://www.askci.com/news/2.html',
                  used: true,
                  passages: [{ passageId: 'p1', text: '正文片段不应泄露' }],
                  provenance: 'search_clue',
                  retrievedAt: '2026-10-11T00:00:01.000Z',
                  toolCallIds: ['call-2'],
                },
              ],
              blocks: [],
            },
          },
        ]),
      },
      session: { findFirst: vi.fn().mockResolvedValue(session([assistant])) },
    };
    const pendingInputs = { list: vi.fn().mockResolvedValue([]) };
    const service = new SessionsService(
      prisma as unknown as PrismaService,
      {} as SessionTitleService,
      {} as never,
      {} as RunRepository,
      pendingInputs as unknown as PendingUserInputService,
      {} as FileStorage,
      { deletePrefix: vi.fn().mockResolvedValue(undefined) } as never,
    );

    const result = await service.detail('user-1', 'session-1', { limit: 100 });
    const agent = (result.session.messages[0]?.metadata as { agent?: Record<string, unknown> })
      ?.agent;
    expect(agent?.sources).toEqual([]);
    expect(agent?.sourceSummaries).toEqual([
      {
        id: 'R1',
        title: '报告大厅',
        url: 'https://www.chinabgao.com/report/1.html',
        domain: 'chinabgao.com',
        kind: 'clue',
        used: false,
      },
      {
        id: 'F1',
        title: '中研网',
        url: 'https://www.askci.com/news/2.html',
        domain: 'askci.com',
        kind: 'fetched',
        used: true,
      },
    ]);
    expect(JSON.stringify(agent?.sourceSummaries)).not.toContain('很长的搜索摘要');
    expect(JSON.stringify(agent?.sourceSummaries)).not.toContain('正文片段不应泄露');
  });
});

describe('SessionsService search', () => {
  it('searches owned sessions and messages case-insensitively across all sessions', async () => {
    const now = new Date('2026-01-02T03:04:05.000Z');
    const prisma = {
      session: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 's-1',
            userId: 'user-1',
            title: 'Timeout 排查记录',
            status: 'active',
            isPinned: false,
            createdAt: now,
            updatedAt: now,
          },
        ]),
      },
      message: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'm-1',
            sessionId: 's-2',
            role: 'assistant',
            content: '请检查网关 timeout 配置并适当放大上游超时时间',
            createdAt: now,
            session: { title: '网关配置' },
          },
        ]),
      },
    };
    const service = new SessionsService(
      prisma as unknown as PrismaService,
      {} as SessionTitleService,
      {} as never,
      {} as RunRepository,
      { list: vi.fn() } as unknown as PendingUserInputService,
      {} as FileStorage,
      { deletePrefix: vi.fn() } as never,
    );

    const result = await service.search('user-1', { query: 'timeout', scope: 'all' });

    expect(result.sessions).toHaveLength(1);
    expect(result.sessions[0]?.title).toBe('Timeout 排查记录');
    expect(result.messages).toEqual([
      {
        messageId: 'm-1',
        sessionId: 's-2',
        sessionTitle: '网关配置',
        role: 'assistant',
        snippet: '请检查网关 timeout 配置并适当放大上游超时时间',
        matchStart: 6,
        matchLength: 7,
        createdAt: now.toISOString(),
      },
    ]);
  });

  it('scopes search to a single session in ascending chronological order', async () => {
    const t1 = new Date('2026-01-01T00:00:00.000Z');
    const prisma = {
      session: { findMany: vi.fn() },
      message: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'm-old',
            sessionId: 's-1',
            role: 'user',
            content: '第一条包含 Redis 缓存的提问',
            createdAt: t1,
            session: { title: '缓存设计' },
          },
        ]),
      },
    };
    const service = new SessionsService(
      prisma as unknown as PrismaService,
      {} as SessionTitleService,
      {} as never,
      {} as RunRepository,
      { list: vi.fn() } as unknown as PendingUserInputService,
      {} as FileStorage,
      { deletePrefix: vi.fn() } as never,
    );

    const result = await service.search('user-1', {
      query: 'redis',
      scope: 'session',
      sessionId: 's-1',
    });

    expect(prisma.session.findMany).not.toHaveBeenCalled();
    expect(prisma.message.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          sessionId: 's-1',
          userId: 'user-1',
          content: { contains: 'redis', mode: 'insensitive' },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      }),
    );
    expect(result.sessions).toEqual([]);
    expect(result.messages[0]).toMatchObject({
      messageId: 'm-old',
      sessionId: 's-1',
      matchStart: 6,
      matchLength: 5,
    });
  });
});
