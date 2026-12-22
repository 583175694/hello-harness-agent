import { describe, expect, it, vi } from 'vitest';

import { AGENT_TOOL_NAMES, assistantResearchProjectionSchema } from '@harness/agent-protocol';

import {
  enforceResearchProjectionByteLimit,
  foldExecutionsForCountLimit,
  RunProjectionArchiver,
  shrinkBlocksForByteLimit,
} from '../../../src/run-storage/run-projection.archiver';
import type { RunObjectStorage } from '../../../src/run-storage/run-object.storage';
import type { RunToolOutputRepository } from '../../../src/run-storage/run-tool-output.repository';

function makeArchiver(storage: Partial<RunObjectStorage>, toolOutputs: Partial<RunToolOutputRepository>) {
  return new RunProjectionArchiver(
    {
      putObject: vi.fn(async (input) => ({ objectKey: input.key })),
      ...storage,
    } as RunObjectStorage,
    {
      upsert: vi.fn(async () => undefined),
      ...toolOutputs,
    } as RunToolOutputRepository,
    { warn: vi.fn(), log: vi.fn() } as never,
  );
}

describe('RunProjectionArchiver', () => {
  it('trimForCheckpoint does not touch object storage', async () => {
    const putObject = vi.fn(async (input) => ({ objectKey: input.key }));
    const archiver = makeArchiver({ putObject }, {});
    const large = 'x'.repeat(9000);
    archiver.trimForCheckpoint({
      executions: [
        {
          toolCallId: 'call-1',
          toolName: AGENT_TOOL_NAMES.externalTool,
          publicName: 'demo',
          subKind: 'mcp',
          input: {},
          status: 'completed',
          startedAt: '2026-10-11T00:00:00.000Z',
          completedAt: '2026-10-11T00:00:01.000Z',
          durationMs: 1000,
          outputPreview: large,
        },
      ],
      sources: [],
      blocks: [],
    });
    expect(putObject).not.toHaveBeenCalled();
  });

  it('archives external tool previews above inline limit', async () => {
    const putObject = vi.fn(async (input) => ({ objectKey: input.key }));
    const upsert = vi.fn(async () => undefined);
    const archiver = makeArchiver({ putObject }, { upsert });
    const prefix = '股'.repeat(2730); // 8190 字节，剩余 2 字节放不下完整 emoji。
    const large = prefix + '📈'.repeat(300);

    const result = await archiver.trimAndPersist({
      runId: 'run-1',
      sessionId: 'session-1',
      projection: {
        executions: [
          {
            toolCallId: 'call-1',
            toolName: AGENT_TOOL_NAMES.externalTool,
            publicName: 'demo',
            subKind: 'mcp',
            input: {},
            status: 'completed',
            startedAt: '2026-10-11T00:00:00.000Z',
            completedAt: '2026-10-11T00:00:01.000Z',
            durationMs: 1000,
            outputPreview: large,
            outputCharCount: large.length,
          },
        ],
        sources: [],
        blocks: [],
      },
    });

    expect(putObject).toHaveBeenCalled();
    expect(upsert).toHaveBeenCalled();
    expect(result.executions[0]).toMatchObject({
      outputRef: 'runs/run-1/tools/call-1/output.json',
      outputBytes: Buffer.byteLength(large),
    });
    expect(result.executions[0]?.outputPreview).toBe(prefix);
    expect(upsert).toHaveBeenCalledWith(expect.objectContaining({ preview: prefix }));
  });

  it.each(['success', 'failure', 'changed'] as const)(
    'waits for staged uploads and only reuses matching successful writes (%s)',
    async (scenario) => {
      let finishUpload!: () => void;
      const gate = new Promise<void>((resolve) => {
        finishUpload = resolve;
      });
      const putObject = vi.fn(async (input) => ({ objectKey: input.key }))
        .mockImplementationOnce(async (input) => {
          await gate;
          if (scenario === 'failure') throw new Error('upload failed');
          return { objectKey: input.key };
        });
      const upsert = vi.fn(async () => undefined);
      const archiver = makeArchiver({ putObject }, { upsert });
      const uploads = new Map();
      const execution = {
        toolCallId: 'call-1',
        toolName: AGENT_TOOL_NAMES.externalTool,
        publicName: 'demo',
        subKind: 'mcp',
        input: {},
        status: 'completed',
        startedAt: '2026-10-11T00:00:00.000Z',
        completedAt: '2026-10-11T00:00:01.000Z',
        durationMs: 1000,
        outputPreview: 'a'.repeat(9000),
      } as const;
      archiver.stageToolOutput('run-1', execution, uploads);
      archiver.stageToolOutput('run-1', execution, uploads);
      const outputPreview = scenario === 'changed' ? 'b'.repeat(9000) : execution.outputPreview;
      const terminal = archiver.trimAndPersist({
        runId: 'run-1',
        sessionId: 'session-1',
        uploads,
        projection: { executions: [{ ...execution, outputPreview }], sources: [], blocks: [] },
      });
      expect(putObject).toHaveBeenCalledTimes(1);
      expect(upsert).not.toHaveBeenCalled();
      finishUpload();
      await terminal;
      expect(putObject).toHaveBeenCalledTimes(scenario === 'success' ? 1 : 2);
      expect(putObject.mock.calls.at(-1)?.[0].content.toString()).toBe(outputPreview);
      expect(upsert).toHaveBeenCalledTimes(1);
    },
  );

  it('keeps small external tool previews inline', async () => {
    const putObject = vi.fn(async (input) => ({ objectKey: input.key }));
    const archiver = makeArchiver({ putObject }, {});
    const preview = 'small-output';

    const result = await archiver.trimAndPersist({
      runId: 'run-1',
      sessionId: 'session-1',
      projection: {
        executions: [
          {
            toolCallId: 'call-1',
            toolName: AGENT_TOOL_NAMES.externalTool,
            publicName: 'demo',
            subKind: 'mcp',
            input: {},
            status: 'completed',
            startedAt: '2026-10-11T00:00:00.000Z',
            completedAt: '2026-10-11T00:00:01.000Z',
            durationMs: 1000,
            outputPreview: preview,
          },
        ],
        sources: [],
        blocks: [],
      },
    });

    expect(putObject).not.toHaveBeenCalled();
    expect(result.executions[0]?.outputPreview).toBe(preview);
  });
});

describe('execution count folding', () => {
  const execution = (index: number, overrides: Record<string, unknown> = {}) => ({
    toolCallId: `call-${index}`,
    toolName: AGENT_TOOL_NAMES.readFile,
    input: { fileId: 'file-1', scope: 'file' as const },
    status: 'completed' as const,
    startedAt: '2026-10-11T00:00:00.000Z',
    completedAt: '2026-10-11T00:00:01.000Z',
    durationMs: 1000,
    ...overrides,
  });

  it('keeps delivery, failed and referenced executions while folding the rest', () => {
    const executions = Array.from({ length: 60 }, (_, index) => execution(index));
    executions[0] = execution(0, { status: 'failed' });
    executions[5] = execution(5, { toolName: AGENT_TOOL_NAMES.createReport });
    const result = foldExecutionsForCountLimit(
      {
        executions,
        sources: [
          {
            kind: 'clue',
            used: false,
            id: 'source-1',
            title: 'demo',
            url: 'https://example.com',
            domain: 'example.com',
            snippet: 'demo',
            provider: 'serp',
            provenance: 'search_clue',
            retrievedAt: '2026-10-11T00:00:00.000Z',
            toolCallIds: ['call-59'],
          },
        ],
        blocks: [],
      },
      10,
      vi.fn(),
    );
    expect(result.executions).toHaveLength(10);
    const ids = result.executions.map((item) => item.toolCallId);
    expect(ids).toContain('call-0');
    expect(ids).toContain('call-5');
    expect(ids).toContain('call-59');
    // 折叠后仍保持原始时间线顺序。
    expect(ids).toEqual([...ids].sort((left, right) => {
      const leftIndex = Number(left.slice('call-'.length));
      const rightIndex = Number(right.slice('call-'.length));
      return leftIndex - rightIndex;
    }));
  });

  it('drops tool activity blocks whose execution was folded', async () => {
    const archiver = makeArchiver({}, {});
    const executions = Array.from({ length: 140 }, (_, index) => execution(index));
    const blocks = Array.from({ length: 140 }, (_, index) => ({
      id: `block-${index}`,
      type: 'tool_activity' as const,
      roundId: 'round-1',
      roundSequence: 1,
      blockSequence: index,
      toolCallId: `call-${index}`,
      toolName: AGENT_TOOL_NAMES.readFile,
      status: 'completed' as const,
      title: '读取文件',
      startedAt: '2026-10-11T00:00:00.000Z',
    }));
    const result = await archiver.trimAndPersist({
      runId: 'run-1',
      sessionId: 'session-1',
      projection: {
        executions,
        sources: [],
        blocks,
      },
    });
    const keptIds = new Set(result.executions.map((item) => item.toolCallId));
    for (const block of result.blocks) {
      if (block.type === 'tool_activity') expect(keptIds.has(block.toolCallId)).toBe(true);
    }
  });

  it('preserves reused-* tool_activity widget blocks even when executions is empty', async () => {
    const archiver = makeArchiver({}, {});
    const blocks = [
      {
        id: 'msg-1-widgets',
        type: 'tool_activity' as const,
        toolCallId: 'reused-msg-1',
        toolName: AGENT_TOOL_NAMES.externalTool,
        status: 'completed' as const,
        title: '复用历史图表数据',
        summary: '已复用 1 个图表组件',
        startedAt: '2026-10-11T00:00:00.000Z',
        completedAt: '2026-10-11T00:00:00.000Z',
        durationMs: 0,
        widgets: [
          {
            id: 'rankings',
            type: 'market.rankings',
            version: 1,
            title: '成交额榜',
            data: { rankings: { date: '20261221', turnoverTop: [] } },
          },
        ],
      },
    ];
    const result = await archiver.trimAndPersist({
      runId: 'run-1',
      sessionId: 'session-1',
      projection: {
        executions: [],
        sources: [],
        blocks,
      },
    });
    expect(result.blocks).toHaveLength(1);
    expect(result.blocks[0]).toMatchObject({
      type: 'tool_activity',
      toolCallId: 'reused-msg-1',
    });
    if (result.blocks[0]?.type === 'tool_activity') {
      expect(result.blocks[0].widgets?.map((w) => w.id)).toEqual(['rankings']);
    }
  });

  it('persists more than the legacy 40-call cap without failing schema validation', async () => {
    const archiver = makeArchiver({}, {});
    const executions = Array.from({ length: 60 }, (_, index) => execution(index));
    const result = await archiver.trimAndPersist({
      runId: 'run-1',
      sessionId: 'session-1',
      projection: { executions, sources: [], blocks: [] },
    });
    expect(result.executions).toHaveLength(60);
  });

  it('folds oversized projections down to the protocol limit', async () => {
    const archiver = makeArchiver({}, {});
    const executions = Array.from({ length: 140 }, (_, index) => execution(index));
    const result = await archiver.trimAndPersist({
      runId: 'run-1',
      sessionId: 'session-1',
      projection: { executions, sources: [], blocks: [] },
    });
    expect(result.executions.length).toBeLessThanOrEqual(128);
  });
});

describe('shrinkBlocksForByteLimit', () => {
  it('keeps tool_activity while dropping reasoning', () => {
    const blocks = shrinkBlocksForByteLimit(
      [
        {
          id: 'r1',
          type: 'reasoning',
          roundId: 'round-1',
          roundSequence: 1,
          blockSequence: 0,
          content: 'x'.repeat(500),
        },
        {
          id: 't1',
          type: 'tool_activity',
          toolCallId: 'call-1',
          toolName: 'web_search',
          status: 'completed',
          title: '搜索',
          startedAt: '2026-10-11T00:00:01.000Z',
        },
      ],
      { maxReasoningChars: 0, dropProcessText: true },
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.type).toBe('tool_activity');
  });
});

describe('enforceResearchProjectionByteLimit', () => {
  it(
    'truncates oversized projections',
    () => {
    const huge = 'y'.repeat(513_000);
    const warned = vi.fn();
    const result = enforceResearchProjectionByteLimit(
      {
        executions: [
          {
            toolCallId: 'call-1',
            toolName: AGENT_TOOL_NAMES.externalTool,
            publicName: 'demo',
            subKind: 'mcp',
            input: {},
            status: 'completed',
            startedAt: '2026-10-11T00:00:00.000Z',
            completedAt: '2026-10-11T00:00:01.000Z',
            durationMs: 1000,
            outputPreview: huge,
          },
        ],
        sources: [],
        blocks: [],
      },
      warned,
    );
    expect(warned).toHaveBeenCalled();
    expect(result.executions[0]?.outputPreview?.length ?? 0).toBeLessThan(huge.length);
    },
    20_000,
  );

  it('keeps passage text aligned with quote.exact when shrinking fetched sources', () => {
    const longText = '段落正文'.repeat(80_000);
    const passage = {
      passageId: 'p1',
      text: longText,
      locator: {
        kind: 'web_text' as const,
        quote: { exact: longText },
        position: { start: 0, end: Array.from(longText).length },
      },
    };
    const warned = vi.fn();
    const result = enforceResearchProjectionByteLimit(
      {
        executions: [],
        sources: [
          {
            kind: 'fetched' as const,
            used: true,
            id: 'src1',
            provenance: 'model_proposed' as const,
            requestedUrl: 'https://example.com/a',
            finalUrl: 'https://example.com/a',
            normalizedUrl: 'https://example.com/a',
            title: '示例',
            contentType: 'text/html',
            retrievedAt: '2026-10-11T00:00:00.000Z',
            contentHash: 'a'.repeat(64),
            cacheStatus: 'miss' as const,
            truncated: true,
            passages: [passage],
            toolCallIds: ['call-1'],
          },
        ],
        blocks: [],
      },
      warned,
    );
    const source = result.sources[0];
    expect(source?.kind).toBe('fetched');
    if (source?.kind !== 'fetched') throw new Error('expected fetched source');
  for (const item of source.passages) {
      expect(item.text).toBe(item.locator.quote.exact);
      expect(item.locator.position.end - item.locator.position.start).toBe(
        Array.from(item.text).length,
      );
    }
    expect(() =>
      assistantResearchProjectionSchema.parse({
        executions: [],
        sources: result.sources,
        blocks: [],
      }),
    ).not.toThrow();
  });

  it('archives large builtin tool previews above inline limit', async () => {
    const putObject = vi.fn(async (input) => ({ objectKey: input.key }));
    const upsert = vi.fn(async () => undefined);
    const archiver = makeArchiver({ putObject }, { upsert });
    const large = 'y'.repeat(9000);

    const result = await archiver.trimAndPersist({
      runId: 'run-builtin',
      sessionId: 'session-1',
      projection: {
        executions: [
          {
            toolCallId: 'call-read-1',
            toolName: AGENT_TOOL_NAMES.readFile,
            input: { fileId: 'file-1', scope: 'lines', startLine: 1, endLine: 100 },
            status: 'completed',
            startedAt: '2026-10-11T00:00:00.000Z',
            completedAt: '2026-10-11T00:00:01.000Z',
            durationMs: 1000,
            outputPreview: large,
            outputCharCount: large.length,
          },
        ],
        sources: [],
        blocks: [],
      },
    });

    expect(putObject).toHaveBeenCalled();
    expect(upsert).toHaveBeenCalled();
    expect(result.executions[0]).toMatchObject({
      outputRef: 'runs/run-builtin/tools/call-read-1/output.json',
      outputBytes: 9000,
    });
    expect(result.executions[0]?.outputPreview?.length ?? 0).toBeLessThan(large.length);
  });
});
