import { describe, expect, it, vi } from 'vitest';
import { RunRepository } from '../../../src/runs/run.repository';
import type { PrismaService } from '../../../src/database/prisma.service';
import type { RunProjectionArchiver } from '../../../src/run-storage/run-projection.archiver';
import type { ActiveRunRegistry } from '../../../src/runs/active-run.registry';

describe('RunRepository.loadSessionWidgets', () => {
  it('reads widgets from AgentRunDetail.researchProjection.blocks and falls back to legacy Message.metadata', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        assistantMessageId: 'msg-2',
        toolCallCount: 1,
        detail: {
          researchProjection: {
            executions: [],
            sources: [],
            blocks: [
              {
                id: 'b2',
                type: 'tool_activity',
                toolCallId: 'c2',
                toolName: 'external_tool',
                status: 'completed',
                title: 'breadth',
                startedAt: '2026-12-21T09:00:00.000Z',
                widgets: [
                  { id: 'breadth', type: 'market.breadth', version: 1, title: '涨跌分布', data: {} },
                ],
              },
            ],
          },
        },
        messages: [{ id: 'msg-2', metadata: {} }],
      },
      {
        assistantMessageId: 'msg-1',
        toolCallCount: 1,
        detail: null,
        messages: [
          {
            id: 'msg-1',
            metadata: {
              blocks: [
                {
                  id: 'b1',
                  type: 'tool_activity',
                  toolCallId: 'c1',
                  toolName: 'external_tool',
                  status: 'completed',
                  title: 'rankings',
                  startedAt: '2026-12-21T08:00:00.000Z',
                  widgets: [
                    {
                      id: 'rankings',
                      type: 'market.rankings',
                      version: 1,
                      title: '个股排名',
                      data: {},
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
    ]);

    const prisma = { agentRun: { findMany } } as unknown as PrismaService;
    const repo = new RunRepository(
      prisma,
      {} as RunProjectionArchiver,
      {} as ActiveRunRegistry,
    );
    const widgets = await repo.loadSessionWidgets('session-1');

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { sessionId: 'session-1', status: 'completed' },
      }),
    );
    expect(widgets.map((w) => w.id)).toEqual(['rankings', 'breadth']);
  });
});
