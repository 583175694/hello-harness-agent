import { describe, expect, it } from 'vitest';
import type { WorkbenchState } from './types';
import {
  formatToolHeadline,
  formatToolRowMeta,
  normalizeToolDetailText,
  parseStrictJsonPreview,
  projectWorkspaceDesk,
  resolveToolDetailDisplay,
  sourcesForTool,
} from './workspace-projection';
import { extractStructuredData } from '../components/structured-data-view';

function baseState(overrides: Partial<WorkbenchState> = {}): WorkbenchState {
  return {
    runId: 'run-1',
    title: '测试任务',
    subtitle: '',
    activeView: 'tool_results',
    activityStatus: 'completed',
    followMode: 'auto',
    executions: [],
    sources: [],
    open: true,
    ...overrides,
  };
}

describe('workspace-projection', () => {
  it('filters executions by current runId and aggregates resident buckets', () => {
    const state = baseState({
      executions: [
        {
          toolCallId: 'c1',
          runId: 'run-1',
          stepId: 's1',
          toolName: 'web_search',
          title: '搜索 A股',
          detail: '',
          status: 'completed',
          elapsed: '1.2s',
          durationMs: 1200,
          inputSummary: 'A股 行情',
        },
        {
          toolCallId: 'c2',
          runId: 'run-1',
          stepId: 's2',
          toolName: 'mcp__tushareMcp__daily',
          title: '查询日线',
          detail: '',
          status: 'failed',
          elapsed: '0.8s',
          durationMs: 800,
          inputSummary: 'ts_code=300006.SZ',
        },
        {
          toolCallId: 'c-old',
          runId: 'run-0',
          stepId: 's0',
          toolName: 'bash',
          title: '旧轮次命令',
          detail: '',
          status: 'completed',
          elapsed: '0.5s',
          durationMs: 500,
          inputSummary: 'ls',
        },
      ],
    });

    const desk = projectWorkspaceDesk(state);
    expect(desk.runExecutions.map((t) => t.toolCallId)).toEqual(['c1', 'c2']);
    expect(desk.byResident[0]).toHaveLength(1);
    expect(desk.byResident[6]).toHaveLength(1);
    expect(desk.mcpTools).toHaveLength(1);
    expect(desk.failedTools.map((t) => t.toolCallId)).toEqual(['c2']);
    expect(desk.searchQueries).toEqual(['A股 行情']);
    expect(desk.totalDurationLabel).toBe('2 秒');
  });

  it('strictly scopes sources to toolCallIds without leaking unrelated sources', () => {
    const sources = [
      {
        id: 'S1',
        title: '归属 c1',
        domain: 'a.com',
        url: 'https://a.com/1',
        excerpt: 'A',
        time: '12:00',
        toolCallIds: ['c1'],
      },
    ];
    const c2 = {
      toolCallId: 'c2',
      runId: 'run-1',
      stepId: 's2',
      toolName: 'web_search',
      title: '搜索',
      detail: '',
      status: 'completed' as const,
      elapsed: '1s',
      inputSummary: 'q',
    };
    expect(sourcesForTool(c2, sources)).toEqual([]);
  });

  it('deduplicates merged sources and prefers fetched/used entries', () => {
    const desk = projectWorkspaceDesk(
      baseState({
        sources: [
          {
            id: 'S1',
            title: '线索标题',
            domain: 'example.com',
            url: 'https://example.com/post',
            normalizedUrl: 'https://example.com/post',
            excerpt: 'clue',
            time: '12:00',
            kind: 'clue',
            toolCallIds: ['c1'],
          },
          {
            id: 'F1',
            title: '正文标题',
            domain: 'example.com',
            url: 'https://example.com/post',
            normalizedUrl: 'https://example.com/post',
            excerpt: 'fetched',
            time: '12:01',
            kind: 'fetched',
            used: true,
            toolCallIds: ['c2'],
          },
        ],
      }),
    );

    expect(desk.allSources).toHaveLength(1);
    expect(desk.allSources[0]!.title).toBe('正文标题');
    expect(desk.allSources[0]!.used).toBe(true);
    expect(desk.allSources[0]!.toolCallIds).toEqual(['c2', 'c1']);
    expect(desk.fetchedSources).toHaveLength(1);
  });
});

describe('extractStructuredData', () => {
  it('detects columnar Tushare-style tables', () => {
    const result = extractStructuredData(
      JSON.stringify({
        endpoint: 'daily',
        rows: 28,
        fields: ['trade_date', 'open', 'close'],
        items: [
          ['20261119', 12.3, 12.74],
          ['20261118', 12.1, 12.31],
        ],
      }),
    );
    expect(result).toEqual({
      kind: 'table',
      columns: ['trade_date', 'open', 'close'],
      rows: [
        { values: ['20261119', '12.3', '12.74'], numericFlags: [true, true, true] },
        { values: ['20261118', '12.1', '12.31'], numericFlags: [true, true, true] },
      ],
      totalRows: 28,
      meta: [{ key: 'endpoint', value: 'daily' }, { key: 'rows', value: '28' }],
    });
  });

  it('detects object arrays and nested lines arrays', () => {
    const result = extractStructuredData('{"lines":[{"lineNumber":1,"text":"hello"}]}');
    expect(result).toEqual({
      kind: 'table',
      columns: ['lineNumber', 'text'],
      rows: [{ values: ['1', 'hello'], numericFlags: [true, false] }],
      totalRows: 1,
      meta: undefined,
    });
  });

  it('detects flat key-value objects and ignores unparseable text', () => {
    expect(extractStructuredData('{"ok":true,"count":3}')).toEqual({
      kind: 'kv',
      entries: [
        { key: 'ok', value: 'true' },
        { key: 'count', value: '3' },
      ],
    });
    expect(extractStructuredData('not json')).toBeNull();
  });
});

describe('formatToolHeadline and formatToolRowMeta', () => {
  it('cleans noisy technical prefixes into readable headlines', () => {
    expect(
      formatToolHeadline({
        toolCallId: 't1',
        runId: 'run-1',
        stepId: 's1',
        toolName: 'mcp__tushareMcp__index_daily',
        title: 'tushareMcp · index_daily',
        detail: '',
        status: 'completed',
        elapsed: '0.2 秒',
        inputSummary: 'fields=["ts_code","close"], ts_code=000001.SH, end_date=20261224',
      }),
    ).toBe('tushareMcp · index_daily · 000001.SH');
  });

  it('formats row meta by live, failed, resultCount, or elapsed fallback', () => {
    const base = {
      toolCallId: 't1',
      runId: 'run-1',
      stepId: 's1',
      toolName: 'web_search',
      title: '搜索',
      detail: '',
      elapsed: '1.5 秒',
      inputSummary: '',
    };
    const fetch = { ...base, toolName: 'web_fetch', status: 'completed' as const, resultCount: 2 };
    expect(formatToolRowMeta({ ...fetch, sourceCount: 0 })).toEqual({
      text: '成功 0 · 失败 2', tone: 'fail',
    });
    expect(formatToolRowMeta({
      ...fetch, sourceCount: 1,
      outputPreview: JSON.stringify({ items: [{ requestedUrl: 'https://example.org', status: 'skipped' }] }),
    }).text).toBe('成功 1 · 跳过 1');
    expect(formatToolRowMeta({ ...base, status: 'running' })).toEqual({
      text: '执行中…',
      tone: 'live',
    });
    expect(formatToolRowMeta({ ...base, status: 'failed' })).toEqual({
      text: '未成功',
      tone: 'fail',
    });
    expect(formatToolRowMeta({ ...base, status: 'completed', resultCount: 10 })).toEqual({
      text: '10 条结果',
    });
    expect(formatToolRowMeta({ ...base, status: 'completed' })).toEqual({ text: '1.5 秒' });
  });
});

describe('normalizeToolDetailText and resolveToolDetailDisplay', () => {
  it('normalizes whitespace and full-width punctuation for deduplication', () => {
    expect(normalizeToolDetailText('  找到 1 个工具：tushareMcp · trade_cal ')).toBe(
      normalizeToolDetailText('找到 1 个工具: tushareMcp · trade_cal'),
    );
  });

  it('suppresses raw JSON outputSummary when JsonViewer parses outputPreview', () => {
    const rawJson =
      '{"iso":"2026-12-25T12:04:08.809Z","date":"2026-12-25","time":"20:04:08","weekday":"星期五","timezone":"Asia/Shanghai"}';
    const parsedJson = parseStrictJsonPreview(rawJson);
    const display = resolveToolDetailDisplay(
      {
        toolCallId: 't-time',
        runId: 'run-1',
        stepId: 's1',
        toolName: 'get_current_time',
        title: '获取当前日期和时间',
        detail: '工具调用已完成',
        status: 'completed',
        elapsed: '7 毫秒',
        inputSummary: '获取当前日期和时间',
        outputSummary: rawJson,
        outputPreview: rawJson,
      },
      { parsedJson, hasLinkedArtifact: false, hasMarket: false },
    );

    expect(display).toEqual({
      summaryText: null,
      plainPreviewText: null,
      isMultilinePreview: false,
      showInputDisclosure: false,
    });
  });

  it('deduplicates punctuation-variant plain text and prefers outputSummary', () => {
    const display = resolveToolDetailDisplay(
      {
        toolCallId: 't-search',
        runId: 'run-1',
        stepId: 's1',
        toolName: 'tool_search',
        title: '检索工具：trade_cal',
        detail: '工具检索已完成',
        status: 'completed',
        elapsed: '3 毫秒',
        inputSummary: 'trade_cal',
        outputSummary: '找到 1 个工具：tushareMcp · trade_cal',
        outputPreview: '找到 1 个工具: tushareMcp · trade_cal',
      },
      { parsedJson: null, hasLinkedArtifact: false, hasMarket: false },
    );

    expect(display).toEqual({
      summaryText: null,
      plainPreviewText: '找到 1 个工具：tushareMcp · trade_cal',
      isMultilinePreview: false,
      showInputDisclosure: false,
    });
  });

  it('suppresses MCP outputSummary matching inputSummary while keeping disclosure', () => {
    const rawJson = '{"items":[["000001.SH",3300]]}';
    const display = resolveToolDetailDisplay(
      {
        toolCallId: 't-mcp',
        runId: 'run-1',
        stepId: 's1',
        toolName: 'mcp__tushareMcp__index_daily',
        title: 'tushareMcp · index_daily',
        detail: '工具调用已完成',
        status: 'completed',
        elapsed: '120 毫秒',
        inputSummary: 'ts_code=000001.SH',
        outputSummary: 'ts_code=000001.SH',
        outputPreview: rawJson,
      },
      { parsedJson: parseStrictJsonPreview(rawJson), hasLinkedArtifact: false, hasMarket: false },
    );

    expect(display).toEqual({
      summaryText: null,
      plainPreviewText: null,
      isMultilinePreview: false,
      showInputDisclosure: true,
    });
  });

  it('preserves informative distinct outputSummary above JSON', () => {
    const rawJson = '{"lines":[{"lineNumber":1,"text":"hello"}]}';
    const display = resolveToolDetailDisplay(
      {
        toolCallId: 't-read',
        runId: 'run-1',
        stepId: 's1',
        toolName: 'read_file',
        title: '读取文件',
        detail: '文件读取已完成',
        status: 'completed',
        elapsed: '200 毫秒',
        inputSummary: 'file-1 · 1-20 行',
        outputSummary: '读取 1 行文件内容',
        outputPreview: rawJson,
      },
      { parsedJson: parseStrictJsonPreview(rawJson), hasLinkedArtifact: false, hasMarket: false },
    );

    expect(display.summaryText).toBe('读取 1 行文件内容');
    expect(display.showInputDisclosure).toBe(true);
  });

  it('preserves failed tool outputSummary even when it equals detail', () => {
    const display = resolveToolDetailDisplay(
      {
        toolCallId: 't-fail',
        runId: 'run-1',
        stepId: 's1',
        toolName: 'mcp__tushareMcp__daily',
        title: 'tushareMcp · daily',
        detail: 'tushare API 错误 [40203]: 没有权限',
        status: 'failed',
        elapsed: '45 毫秒',
        inputSummary: 'ts_code=000001.SZ',
        outputSummary: 'tushare API 错误 [40203]: 没有权限',
      },
      { parsedJson: null, hasLinkedArtifact: false, hasMarket: false },
    );

    expect(display.summaryText).toBe('tushare API 错误 [40203]: 没有权限');
  });

  it('hides generic fallback when structured output exists and shows it when no output exists', () => {
    const rawJson = '{"ok":true}';
    expect(
      resolveToolDetailDisplay(
        {
          toolCallId: 't-1',
          runId: 'run-1',
          stepId: 's1',
          toolName: 'read_file',
          title: '读取文件',
          detail: '已完成',
          status: 'completed',
          elapsed: '10 毫秒',
          inputSummary: '',
          outputPreview: rawJson,
        },
        { parsedJson: parseStrictJsonPreview(rawJson), hasLinkedArtifact: false, hasMarket: false },
      ).summaryText,
    ).toBeNull();

    expect(
      resolveToolDetailDisplay(
        {
          toolCallId: 't-2',
          runId: 'run-1',
          stepId: 's2',
          toolName: 'read_file',
          title: '读取文件',
          detail: '文件读取已完成',
          status: 'completed',
          elapsed: '10 毫秒',
          inputSummary: '',
        },
        { parsedJson: null, hasLinkedArtifact: false, hasMarket: false },
      ).summaryText,
    ).toBe('文件读取已完成');
  });
});
