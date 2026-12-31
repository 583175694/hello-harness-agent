import { describe, expect, it, vi } from 'vitest';

import { PrismaService } from '../../../src/database/prisma.service';
import { ActiveRunRegistry } from '../../../src/runs/active-run.registry';
import { RunRepository } from '../../../src/runs/run.repository';
import type { RunProjectionArchiver } from '../../../src/run-storage/run-projection.archiver';

function passThroughArchiver(): RunProjectionArchiver {
  return {
    trimForCheckpoint: vi.fn((projection) => projection),
    trimAndPersist: vi.fn(async (input) => input.projection),
  } as unknown as RunProjectionArchiver;
}

function transcriptItem(overrides: Record<string, unknown> = {}) {
  return {
    id: crypto.randomUUID(),
    sessionId: 'session-1',
    runId: 'old-run',
    messageId: null,
    sequence: 1,
    runSequence: 1,
    kind: 'assistant',
    state: 'committed',
    content: '回答',
    reasoning: '历史推理',
    toolCalls: null,
    toolCallId: null,
    metadata: null,
    provider: 'other-provider',
    model: 'other-model',
    reasoningEffort: 'high',
    reasoningFormat: 'other.reasoning.v1',
    schemaVersion: 1,
    createdAt: new Date(),
    ...overrides,
  };
}

describe('RunRepository reasoning transcript boundaries', () => {
  it('restores a durable tool control outcome without changing provider-visible content', async () => {
    const prisma = {
      agentRun: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'run-1',
          sessionId: 'session-1',
          provider: 'deepseek',
          reasoningFormat: null,
        }),
      },
      modelTranscriptItem: {
        findMany: vi.fn().mockResolvedValue([
          transcriptItem({
            runId: 'run-1',
            kind: 'user',
            state: 'active',
            content: '执行审批工具',
            reasoning: null,
            provider: 'deepseek',
            reasoningFormat: null,
          }),
          transcriptItem({
            sequence: 2,
            runSequence: 2,
            toolCalls: [{ id: 'call-1', name: 'approval_test', arguments: '{}' }],
            reasoning: null,
            provider: 'deepseek',
            reasoningFormat: null,
          }),
          transcriptItem({
            sequence: 3,
            runSequence: 3,
            kind: 'tool_result',
            content: '{"ok":true}',
            reasoning: null,
            toolCallId: 'call-1',
            metadata: { toolControlOutcome: 'approved_by_user' },
            provider: 'deepseek',
            reasoningFormat: null,
          }),
        ]),
      },
    };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    await expect(repository.loadTranscript('run-1')).resolves.toContainEqual({
      role: 'tool',
      content: '{"ok":true}',
      toolCallId: 'call-1',
      controlOutcome: 'approved_by_user',
    });
  });

  it('persists tool control outcomes in transcript metadata', async () => {
    const create = vi.fn().mockResolvedValue({});
    const tx = {
      agentRun: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'run-1',
          sessionId: 'session-1',
          assistantMessageId: 'assistant-1',
          provider: 'deepseek',
          model: 'test-model',
          reasoningEffort: 'high',
          reasoningFormat: null,
          status: 'running',
        }),
      },
      modelTranscriptItem: {
        findFirst: vi.fn().mockResolvedValue(null),
        create,
      },
    };
    const prisma = { ...tx, $transaction: vi.fn(async (callback) => callback(tx)) };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    await repository.appendTranscriptItem('run-1', {
      role: 'tool',
      content: '{"ok":true}',
      toolCallId: 'call-1',
      controlOutcome: 'approved_by_user',
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: { toolControlOutcome: 'approved_by_user' },
        }),
      }),
    );
  });
  it('does not apply native reasoning compatibility checks to final no-tool reasoning', async () => {
    const prisma = {
      agentRun: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'run-1',
          sessionId: 'session-1',
          provider: 'deepseek',
          reasoningFormat: 'deepseek.reasoning_content.v1',
        }),
      },
      modelTranscriptItem: {
        findMany: vi.fn().mockResolvedValue([
          transcriptItem(),
          transcriptItem({
            id: 'current-user',
            runId: 'run-1',
            sequence: 2,
            kind: 'user',
            state: 'active',
            content: '新问题',
            reasoning: null,
            provider: 'deepseek',
            model: 'deepseek-v4-pro',
            reasoningFormat: 'deepseek.reasoning_content.v1',
          }),
        ]),
      },
    };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    await expect(repository.loadTranscript('run-1')).resolves.toEqual([
      { role: 'assistant', content: '回答', reasoning: '历史推理' },
      { role: 'user', content: '新问题' },
    ]);
  });

  it('rejects incompatible reasoning that belongs to a historical tool-call unit', async () => {
    const prisma = {
      agentRun: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'run-1',
          sessionId: 'session-1',
          provider: 'deepseek',
          reasoningFormat: 'deepseek.reasoning_content.v1',
        }),
      },
      modelTranscriptItem: {
        findMany: vi.fn().mockResolvedValue([
          transcriptItem({
            toolCalls: [
              {
                id: 'call-1',
                name: 'web_search',
                arguments: '{}',
                blockSequence: 1,
                providerIndex: 0,
              },
            ],
          }),
          transcriptItem({
            id: 'tool-result',
            sequence: 2,
            runSequence: 2,
            kind: 'tool_result',
            content: '{"ok":true}',
            reasoning: null,
            toolCallId: 'call-1',
          }),
          transcriptItem({
            id: 'current-user',
            runId: 'run-1',
            sequence: 3,
            kind: 'user',
            state: 'active',
            content: '新问题',
            reasoning: null,
            provider: 'deepseek',
            model: 'deepseek-v4-pro',
            reasoningFormat: 'deepseek.reasoning_content.v1',
          }),
        ]),
      },
    };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    await expect(repository.loadTranscript('run-1')).rejects.toThrow(
      'MODEL_TRANSCRIPT_INCOMPATIBLE',
    );
  });

  it('deletes active transcript items when reconciliation interrupts a zero-progress run', async () => {
    const deleteMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      agentRun: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'run-1',
            sessionId: 'session-1',
            provider: 'deepseek',
            model: 'deepseek-flash',
            reasoningEffort: 'high',
            reasoningFormat: null,
            assistantMessageId: 'assistant-1',
            messages: [{ id: 'assistant-1', metadata: {} }],
          },
        ]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      message: { update: vi.fn().mockResolvedValue({}) },
      modelTranscriptItem: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'item-1', kind: 'user', runSequence: 1, toolCalls: null, toolCallId: null },
        ]),
        deleteMany,
      },
      $transaction: vi.fn(async (callback) => callback(prisma)),
    };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    await (
      repository as unknown as {
        interruptRuns(where: Record<string, unknown>): Promise<void>;
      }
    ).interruptRuns({ status: 'running' });

    expect(deleteMany).toHaveBeenCalledWith({
      where: { runId: 'run-1', state: 'active' },
    });
  });

  it('preserves artifact version context when flushing a run checkpoint', async () => {
    const artifactVersionContext = {
      seriesId: 'series-1',
      baseArtifactId: 'artifact-1',
      expectedCurrentArtifactId: 'artifact-1',
    };
    const updateMany = vi.fn().mockResolvedValue({ count: 1 });
    const tx = {
      agentRun: {
        findUnique: vi.fn().mockResolvedValue({
          metadata: { artifactVersionContext },
          sessionId: 'session-1',
        }),
        updateMany,
      },
      message: {
        findUnique: vi.fn().mockResolvedValue({ metadata: { draftVersion: 0 } }),
        update: vi.fn().mockResolvedValue({}),
      },
      agentRunDetail: { upsert: vi.fn().mockResolvedValue({}) },
    };
    const prisma = { ...tx, $transaction: vi.fn(async (callback) => callback(tx)) };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    await expect(
      repository.flush(
        'run-1',
        'assistant-1',
        {
          model: 'deepseek-v4-flash',
          blocks: [],
          toolCallCount: 0,
          executions: [],
          sources: [],
          observability: { modelRounds: [] },
        } as never,
        1,
        1,
      ),
    ).resolves.toBe(true);

    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: {
            artifactVersionContext,
            observability: { modelRounds: [] },
          },
        }),
      }),
    );
  });

  it('atomically persists the in-memory compaction state when a run completes', async () => {
    const compactionState = {
      summary: 'summary',
      coveredMessageCount: 8,
      coveredThroughItemId: null,
      version: 2,
      tokenCount: 10,
    };
    const tx = {
      agentRun: {
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUnique: vi.fn().mockResolvedValue({ sessionId: 'session-1', metadata: {} }),
      },
      contextCompactionState: { upsert: vi.fn().mockResolvedValue({}) },
      modelTranscriptItem: {
        updateMany: vi.fn().mockResolvedValue({ count: 2 }),
        deleteMany: vi.fn(),
      },
      message: { update: vi.fn().mockResolvedValue({}) },
      agentRunDetail: { upsert: vi.fn().mockResolvedValue({}) },
    };
    const prisma = { ...tx, $transaction: vi.fn(async (callback) => callback(tx)) };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    await expect(
      repository.terminal({
        runId: 'run-1',
        assistantMessageId: 'assistant-1',
        status: 'completed',
        projection: {
          model: 'deepseek-v4-flash',
          blocks: [],
          toolCallCount: 0,
          executions: [],
          sources: [],
          observability: { modelRounds: [] },
        } as never,
        lastEventSequence: 3,
        draftVersion: 1,
        context: {
          version: 1,
          roundSequence: 1,
          attempt: 1,
          estimatedInputTokens: 100,
          promptBudget: 200,
          compactionTriggered: false,
          finalResponseOnly: false,
          messages: [{ role: 'user', content: 'large historical context' }],
          response: { content: 'large model response' },
          tools: [{ name: 'large tool definition' }],
        },
        compactionState,
      }),
    ).resolves.toBe(true);

    expect(tx.contextCompactionState.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { sessionId: 'session-1' },
        create: expect.objectContaining({ summary: 'summary', coveredMessageCount: 8 }),
      }),
    );
    expect(tx.modelTranscriptItem.updateMany).toHaveBeenCalled();
    expect(tx.message.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: expect.objectContaining({
            deliveryStatus: 'completed',
            agent: expect.objectContaining({ detailRef: 'run-1' }),
          }),
        }),
      }),
    );
    expect(tx.agentRunDetail.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          researchProjection: expect.objectContaining({
            context: expect.objectContaining({ messages: [], tools: [] }),
          }),
        }),
      }),
    );
  });

  it.each(['failed', 'cancelled'] as const)(
    'does not persist compaction state when a run ends as %s',
    async (status) => {
      const tx = {
        agentRun: {
          findUnique: vi.fn().mockResolvedValue({
            metadata: {},
            sessionId: 'session-1',
            provider: 'deepseek',
            model: 'deepseek-flash',
            reasoningEffort: 'high',
            reasoningFormat: null,
          }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        contextCompactionState: { upsert: vi.fn() },
        modelTranscriptItem: {
          findMany: vi.fn().mockResolvedValue([
            { id: 'item-1', kind: 'user', runSequence: 1, toolCalls: null, toolCallId: null },
          ]),
          findFirst: vi.fn().mockResolvedValue({ sequence: 1 }),
          create: vi.fn().mockResolvedValue({}),
          updateMany: vi.fn().mockResolvedValue({ count: 2 }),
          deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
        message: { update: vi.fn().mockResolvedValue({}) },
        agentRunDetail: { upsert: vi.fn().mockResolvedValue({}) },
      };
      const prisma = { ...tx, $transaction: vi.fn(async (callback) => callback(tx)) };
      const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

      await repository.terminal({
        runId: 'run-1',
        assistantMessageId: 'assistant-1',
        status,
        projection: {
          model: 'deepseek-v4-flash',
          blocks: [],
          toolCallCount: 0,
          executions: [],
          sources: [],
          observability: { modelRounds: [] },
        } as never,
        lastEventSequence: 3,
        draftVersion: 1,
      });

      expect(tx.contextCompactionState.upsert).not.toHaveBeenCalled();
      if (status === 'failed') {
        expect(tx.modelTranscriptItem.deleteMany).toHaveBeenCalled();
      } else {
        expect(tx.modelTranscriptItem.updateMany).toHaveBeenCalledWith({
          where: { runId: 'run-1', state: 'active' },
          data: { state: 'committed' },
        });
      }
    },
  );

  it('closes and commits zero-progress cancelled run with synthetic assistant placeholder', async () => {
    const create = vi.fn().mockResolvedValue({});
    const updateMany = vi.fn().mockResolvedValue({ count: 2 });
    const tx = {
      agentRun: {
        findUnique: vi.fn().mockResolvedValue({
          metadata: {},
          sessionId: 'session-1',
          provider: 'deepseek',
          model: 'deepseek-flash',
          reasoningEffort: 'high',
          reasoningFormat: null,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      contextCompactionState: { upsert: vi.fn() },
      modelTranscriptItem: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'item-1', kind: 'user', runSequence: 1, toolCalls: null, toolCallId: null },
        ]),
        findFirst: vi.fn().mockResolvedValue({ sequence: 5 }),
        create,
        updateMany,
        deleteMany: vi.fn(),
      },
      message: { update: vi.fn().mockResolvedValue({}) },
      agentRunDetail: { upsert: vi.fn().mockResolvedValue({}) },
    };
    const prisma = { ...tx, $transaction: vi.fn(async (callback) => callback(tx)) };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    await repository.terminal({
      runId: 'run-1',
      assistantMessageId: 'assistant-1',
      status: 'cancelled',
      projection: {
        model: 'deepseek-v4-flash',
        blocks: [],
        toolCallCount: 0,
        executions: [],
        sources: [],
        observability: { modelRounds: [] },
      } as never,
      lastEventSequence: 1,
      draftVersion: 1,
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'assistant',
          content: '[本轮回答已被用户取消]',
          reasoning: null,
          sequence: 6,
          runSequence: 2,
          metadata: { synthetic: true, reason: 'run_cancelled' },
        }),
      }),
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: { runId: 'run-1', state: 'active' },
      data: { state: 'committed' },
    });
  });

  it('closes and commits transcript when a queued run is cancelled', async () => {
    const create = vi.fn().mockResolvedValue({});
    const updateMany = vi.fn().mockResolvedValue({ count: 2 });
    const tx = {
      agentRun: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'run-queued',
          sessionId: 'session-1',
          assistantMessageId: 'assistant-1',
          provider: 'deepseek',
          model: 'deepseek-flash',
          reasoningEffort: 'high',
          reasoningFormat: null,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      message: {
        findUnique: vi.fn().mockResolvedValue({ id: 'assistant-1', metadata: {} }),
        update: vi.fn().mockResolvedValue({}),
      },
      modelTranscriptItem: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'item-1', kind: 'user', runSequence: 1, toolCalls: null, toolCallId: null },
        ]),
        findFirst: vi.fn().mockResolvedValue({ sequence: 1 }),
        create,
        updateMany,
      },
    };
    const prisma = { ...tx, $transaction: vi.fn(async (callback) => callback(tx)) };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    await expect(repository.requestCancel('run-queued')).resolves.toBe('cancelled');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'assistant',
          content: '[本轮回答已被用户取消]',
          state: 'active',
        }),
      }),
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: { runId: 'run-queued', state: 'active' },
      data: { state: 'committed' },
    });
  });

  it('commits partialAssistantText without reasoning when cancelled mid-stream', async () => {
    const create = vi.fn().mockResolvedValue({});
    const updateMany = vi.fn().mockResolvedValue({ count: 2 });
    const tx = {
      agentRun: {
        findUnique: vi.fn().mockResolvedValue({
          metadata: {},
          sessionId: 'session-1',
          provider: 'deepseek',
          model: 'deepseek-flash',
          reasoningEffort: 'high',
          reasoningFormat: null,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      contextCompactionState: { upsert: vi.fn() },
      modelTranscriptItem: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'item-1', kind: 'user', runSequence: 1, toolCalls: null, toolCallId: null },
        ]),
        findFirst: vi.fn().mockResolvedValue({ sequence: 1 }),
        create,
        updateMany,
        deleteMany: vi.fn(),
      },
      message: { update: vi.fn().mockResolvedValue({}) },
      agentRunDetail: { upsert: vi.fn().mockResolvedValue({}) },
    };
    const prisma = { ...tx, $transaction: vi.fn(async (callback) => callback(tx)) };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    await repository.terminal({
      runId: 'run-1',
      assistantMessageId: 'assistant-1',
      status: 'cancelled',
      projection: {
        model: 'deepseek-v4-flash',
        blocks: [],
        toolCallCount: 0,
        executions: [],
        sources: [],
        observability: { modelRounds: [] },
      } as never,
      lastEventSequence: 2,
      draftVersion: 1,
      partialAssistantText: '我已经查到第一步结果',
    });

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'assistant',
          content: '我已经查到第一步结果\n\n[以上回答已被用户中断]',
          reasoning: null,
          metadata: { synthetic: true, partial: true, reason: 'run_cancelled' },
        }),
      }),
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: { runId: 'run-1', state: 'active' },
      data: { state: 'committed' },
    });
  });

  it('synthesizes only missing tool_result and closing assistant when cancelled mid-tool-batch', async () => {
    const create = vi.fn().mockResolvedValue({});
    const updateMany = vi.fn().mockResolvedValue({ count: 5 });
    const tx = {
      agentRun: {
        findUnique: vi.fn().mockResolvedValue({
          metadata: {},
          sessionId: 'session-1',
          provider: 'deepseek',
          model: 'deepseek-flash',
          reasoningEffort: 'high',
          reasoningFormat: null,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      contextCompactionState: { upsert: vi.fn() },
      modelTranscriptItem: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'item-1', kind: 'user', runSequence: 1, toolCalls: null, toolCallId: null },
          {
            id: 'item-2',
            kind: 'assistant',
            runSequence: 2,
            toolCalls: [
              { id: 'call-1', name: 'web_search', arguments: '{}' },
              { id: 'call-2', name: 'web_fetch', arguments: '{}' },
            ],
            toolCallId: null,
          },
          {
            id: 'item-3',
            kind: 'tool_result',
            runSequence: 3,
            toolCalls: null,
            toolCallId: 'call-1',
          },
        ]),
        findFirst: vi.fn().mockResolvedValue({ sequence: 10 }),
        create,
        updateMany,
        deleteMany: vi.fn(),
      },
      message: { update: vi.fn().mockResolvedValue({}) },
      agentRunDetail: { upsert: vi.fn().mockResolvedValue({}) },
    };
    const prisma = { ...tx, $transaction: vi.fn(async (callback) => callback(tx)) };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    await repository.terminal({
      runId: 'run-1',
      assistantMessageId: 'assistant-1',
      status: 'cancelled',
      projection: {
        model: 'deepseek-v4-flash',
        blocks: [],
        toolCallCount: 2,
        executions: [],
        sources: [],
        observability: { modelRounds: [] },
      } as never,
      lastEventSequence: 4,
      draftVersion: 1,
    });

    expect(create).toHaveBeenCalledTimes(2);
    expect(create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'tool_result',
          toolCallId: 'call-2',
          sequence: 11,
          runSequence: 4,
          metadata: { synthetic: true, reason: 'run_cancelled' },
        }),
      }),
    );
    expect(create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'assistant',
          content: '[本轮运行已被用户中断]',
          sequence: 12,
          runSequence: 5,
          metadata: { synthetic: true, reason: 'run_cancelled' },
        }),
      }),
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: { runId: 'run-1', state: 'active' },
      data: { state: 'committed' },
    });
  });

  it('closes and commits a failed run that already has tool or text progress', async () => {
    const create = vi.fn().mockResolvedValue({});
    const updateMany = vi.fn().mockResolvedValue({ count: 4 });
    const tx = {
      agentRun: {
        findUnique: vi.fn().mockResolvedValue({
          metadata: {},
          sessionId: 'session-1',
          provider: 'deepseek',
          model: 'deepseek-flash',
          reasoningEffort: 'high',
          reasoningFormat: null,
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      contextCompactionState: { upsert: vi.fn() },
      modelTranscriptItem: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'item-1', kind: 'user', runSequence: 1, toolCalls: null, toolCallId: null },
          {
            id: 'item-2',
            kind: 'assistant',
            runSequence: 2,
            toolCalls: [{ id: 'call-1', name: 'web_search', arguments: '{}' }],
            toolCallId: null,
          },
          {
            id: 'item-3',
            kind: 'tool_result',
            runSequence: 3,
            toolCalls: null,
            toolCallId: 'call-1',
          },
        ]),
        findFirst: vi.fn().mockResolvedValue({ sequence: 3 }),
        create,
        updateMany,
        deleteMany: vi.fn(),
      },
      message: { update: vi.fn().mockResolvedValue({}) },
      agentRunDetail: { upsert: vi.fn().mockResolvedValue({}) },
    };
    const prisma = { ...tx, $transaction: vi.fn(async (callback) => callback(tx)) };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    await repository.terminal({
      runId: 'run-1',
      assistantMessageId: 'assistant-1',
      status: 'failed',
      projection: {
        model: 'deepseek-v4-flash',
        blocks: [],
        toolCallCount: 1,
        executions: [],
        sources: [],
        observability: { modelRounds: [] },
      } as never,
      lastEventSequence: 4,
      draftVersion: 1,
      error: { code: 'UPSTREAM_TIMEOUT', detail: '上游超时' },
    });

    expect(tx.modelTranscriptItem.deleteMany).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'assistant',
          content: '[本轮运行因错误中断（UPSTREAM_TIMEOUT）]',
          metadata: { synthetic: true, reason: 'run_failed' },
        }),
      }),
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: { runId: 'run-1', state: 'active' },
      data: { state: 'committed' },
    });
  });

  it('closes and commits progressed transcript when reconciliation interrupts a run', async () => {
    const create = vi.fn().mockResolvedValue({});
    const updateMany = vi.fn().mockResolvedValue({ count: 3 });
    const deleteMany = vi.fn();
    const prisma = {
      agentRun: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'run-1',
            sessionId: 'session-1',
            provider: 'deepseek',
            model: 'deepseek-flash',
            reasoningEffort: 'high',
            reasoningFormat: null,
            assistantMessageId: 'assistant-1',
            messages: [{ id: 'assistant-1', metadata: {} }],
          },
        ]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      message: { update: vi.fn().mockResolvedValue({}) },
      modelTranscriptItem: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'item-1', kind: 'user', runSequence: 1, toolCalls: null, toolCallId: null },
          {
            id: 'item-2',
            kind: 'assistant',
            runSequence: 2,
            toolCalls: [{ id: 'call-1', name: 'web_search', arguments: '{}' }],
            toolCallId: null,
          },
        ]),
        findFirst: vi.fn().mockResolvedValue({ sequence: 2 }),
        create,
        updateMany,
        deleteMany,
      },
      $transaction: vi.fn(async (callback) => callback(prisma)),
    };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    await (
      repository as unknown as {
        interruptRuns(where: Record<string, unknown>): Promise<void>;
      }
    ).interruptRuns({ status: 'running' });

    expect(deleteMany).not.toHaveBeenCalled();
    expect(create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'tool_result',
          toolCallId: 'call-1',
          metadata: { synthetic: true, reason: 'run_failed' },
        }),
      }),
    );
    expect(create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          kind: 'assistant',
          content: '[本轮运行因错误中断（RUN_INTERRUPTED）]',
        }),
      }),
    );
    expect(updateMany).toHaveBeenCalledWith({
      where: { runId: 'run-1', state: 'active' },
      data: { state: 'committed' },
    });
  });
});

describe('RunRepository run detail access', () => {
  it('falls back to legacy message metadata when AgentRunDetail is missing', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      id: 'run-legacy',
      assistantMessageId: 'assistant-legacy',
      toolCallCount: 2,
      detail: null,
      messages: [
        {
          id: 'assistant-legacy',
          metadata: {
            agent: {
              toolCallCount: 2,
              executions: [
                {
                  toolCallId: 'call-1',
                  toolName: 'web_search',
                  status: 'completed',
                  input: { query: 'test' },
                  startedAt: '2026-10-12T04:00:00.000Z',
                  completedAt: '2026-10-12T04:00:01.000Z',
                  durationMs: 1000,
                  resultCount: 1,
                },
              ],
              sources: [],
            },
          },
        },
      ],
    });
    const repository = new RunRepository(
      { agentRun: { findFirst } } as unknown as PrismaService,
      passThroughArchiver(),
    );

    await expect(repository.detail('run-legacy', 'user-1')).resolves.toMatchObject({
      runId: 'run-legacy',
      executions: [{ toolCallId: 'call-1' }],
    });
  });

  it('does not fall back to another user when reading run detail', async () => {
    const findFirst = vi.fn().mockResolvedValue(undefined);
    const repository = new RunRepository(
      { agentRun: { findFirst } } as unknown as PrismaService,
      passThroughArchiver(),
    );

    await expect(
      repository.detail('run-belongs-to-someone-else', 'user-1'),
    ).resolves.toBeUndefined();
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'run-belongs-to-someone-else', session: { userId: 'user-1' } },
      }),
    );
  });

  it('skips interrupting a run still active in the local ActiveRunRegistry', async () => {
    const activeRuns = new ActiveRunRegistry();
    const $transaction = vi.fn();
    const prisma = {
      agentRun: {
        findMany: vi.fn(),
      },
      $transaction,
    };
    const repository = new RunRepository(
      prisma as unknown as PrismaService,
      passThroughArchiver(),
      activeRuns,
    );
    activeRuns.register({
      runId: 'run-live',
      sessionId: 'session-1',
      status: 'running',
      profile: { provider: 'deepseek', model: 'deepseek-flash', reasoningEffort: 'high' },
      assistantMessageId: 'assistant-1',
      assistantContent: '',
      blocks: [],
      executions: [],
      sources: [],
      toolCallCount: 0,
      lastEventSequence: 0,
      createdAt: new Date().toISOString(),
    });
    prisma.agentRun.findMany.mockResolvedValue([
      {
        id: 'run-live',
        assistantMessageId: 'assistant-1',
        ownerInstanceId: repository.instanceId,
        messages: [],
      },
    ]);

    await repository.interruptStaleForSession('session-1');
    expect($transaction).not.toHaveBeenCalled();
  });

  it('re-checks stale heartbeat threshold inside updateMany during reconciliation', async () => {
    const updateMany = vi.fn().mockResolvedValue({ count: 0 });
    const tx = {
      agentRun: { updateMany },
      message: { update: vi.fn() },
      modelTranscriptItem: { deleteMany: vi.fn() },
    };
    const prisma = {
      agentRun: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'run-raced',
            assistantMessageId: 'assistant-1',
            ownerInstanceId: 'other-instance',
            messages: [],
          },
        ]),
      },
      $transaction: vi.fn(async (callback) => callback(tx)),
    };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    await repository.interruptStaleForSession('session-1');
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'run-raced',
          OR: expect.arrayContaining([
            { heartbeatAt: { lt: expect.any(Date) } },
            { heartbeatAt: null, createdAt: { lt: expect.any(Date) } },
          ]),
        }),
      }),
    );
  });

  it('onModuleInit only interrupts stale-heartbeat runs from other instances', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const prisma = {
      agentRun: { findMany },
    };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    await repository.onModuleInit();
    repository.onModuleDestroy();

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: expect.arrayContaining([
            expect.objectContaining({
              OR: [
                { heartbeatAt: { lt: expect.any(Date) } },
                { heartbeatAt: null, createdAt: { lt: expect.any(Date) } },
              ],
            }),
            { NOT: { ownerInstanceId: repository.instanceId } },
          ]),
        }),
      }),
    );
  });

  it('returns user_busy when user reaches MAX_ACTIVE_RUNS_PER_USER', async () => {
    const tx = {
      $queryRaw:vi.fn(),
      session: { findFirst: vi.fn().mockResolvedValue({ id: 'session-2' }) },
      agentRun: {
        findUnique: vi.fn().mockResolvedValue(null),
        findFirst: vi.fn().mockResolvedValue(null),
        count: vi.fn().mockResolvedValue(2),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (callback) => callback(tx)),
    };
    const repository = new RunRepository(prisma as unknown as PrismaService, passThroughArchiver());

    const result = await repository.create({
      userId: 'user-1',
      sessionId: 'session-2',
      content: 'hi',
      idempotencyKey: 'idem-1',
      payloadHash: 'hash-1',
      runId: 'run-new',
      userMessageId: 'u-1',
      assistantMessageId: 'a-1',
      provider: 'deepseek',
      model: 'deepseek-chat',
      reasoningEffort: 'high',
      reasoningFormat: undefined,
    });

    expect(result).toEqual({ kind: 'user_busy' });
  });
});
