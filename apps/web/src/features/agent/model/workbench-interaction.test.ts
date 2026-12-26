import { afterEach, describe, it, expect, vi } from 'vitest';
import type { ArtifactRef } from '@harness/agent-protocol';
import {
  changePanel,
  reconcilePanel,
  resumeLabel,
  startRun,
  visibleWorkbench,
  type WebSession,
} from './workbench-interaction';
import { createMotion } from '../components/town/motion';
import { projectTown } from '../components/town/projection';
import { runOutputs } from './workbench-selection';
import { openPolicy } from './workbench-open-policy';
import { savePanel, restorePanel, clearPanels } from './workbench-storage';
import type { ToolCallView, WorkbenchState } from './types';
import { panelBounds } from '../hooks/use-agent-split-layout';

function tool(id: string): ToolCallView {
  return {
    toolCallId: id,
    runId: 'B',
    title: 'private title',
    stepId: id,
    toolName: id === '1' ? 'web_search' : 'web_fetch',
    status: 'completed',
    elapsed: '1s',
    detail: '',
    inputSummary: '',
  };
}
function file(artifactId: string, runId = 'B'): ArtifactRef {
  return {
    artifactId,
    runId,
    fileId: artifactId,
    fileName: 'private name',
    fileKind: 'pdf',
    status: 'ready',
    mediaType: 'application/pdf',
    size: 150,
    createdAt: '2026-12-17T00:00:00Z',
  };
}
function research(): WorkbenchState {
  return {
    title: 'private',
    subtitle: '',
    runId: 'B',
    open: false,
    followMode: 'auto',
    activeView: 'tool_results',
    activityStatus: 'running',
    plan: {
      plan: [
        { step: 'one', status: 'completed' },
        { step: 'two', status: 'in_progress' },
      ],
    },
    executions: [tool('1'), tool('2')],
    sources: [
      {
        id: 'F1',
        title: '',
        domain: '',
        url: '',
        excerpt: '',
        time: '',
        kind: 'fetched',
        passages: [{ text: 'private text' } as never],
      },
    ],
  };
}
function session(w = research()): WebSession {
  return {
    label: 'test',
    subtitle: '',
    activeRunId: 'B',
    workbench: w,
    conversation: [
      {
        id: 'a',
        runId: 'A',
        kind: 'assistant',
        blocks: [],
        workbench: { ...research(), runId: 'A', activityStatus: 'completed' },
      },
      { id: 'b', runId: 'B', kind: 'assistant', blocks: [], pending: true, workbench: w },
    ],
  };
}
const pin = {
  type: 'focus',
  target: { kind: 'tool_call', toolCallId: '1', runId: 'A', stepId: '1' },
} as const;
const open = (s: WebSession) => reconcilePanel(s, s, 'tool', true);
afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});
describe('desktop workbench intent', () => {
  it('opens workspace for non-simple tasks and skips lightweight or waiting runs', () => {
    const w = research();
    expect(openPolicy(w)).toBe('tool_results');
    // Plan alone (>= 2 steps) opens workspace
    expect(openPolicy({ ...w, executions: [], sources: [] })).toBe('tool_results');
    // Two substantive tools without a plan open workspace (MCP, read_file, search, etc.)
    expect(
      openPolicy({
        ...w,
        plan: undefined,
        sources: [],
        executions: [
          { ...tool('1'), toolName: 'mcp__tushareMcp__daily' },
          { ...tool('2'), toolName: 'read_file' },
        ],
      }),
    ).toBe('tool_results');
    // A single heavy tool (bash / create_report / ppt_export) opens workspace while running
    for (const heavy of ['bash', 'execute_command', 'create_file', 'create_report', 'ppt_export']) {
      expect(
        openPolicy({
          ...w,
          plan: undefined,
          sources: [],
          executions: [{ ...tool('1'), toolName: heavy, status: 'running' }],
        }),
      ).toBe('tool_results');
    }
    // Delivered outputs open deliverables directly
    expect(openPolicy({ ...w, artifacts: [file('out')] })).toBe('deliverables');
    // Simple/lightweight/waiting runs do not auto-open
    for (const patch of [
      { plan: undefined, sources: [], executions: [] },
      { plan: undefined, sources: [], executions: [tool('1')] },
      {
        plan: undefined,
        sources: [],
        executions: [
          { ...tool('1'), toolName: 'get_current_time' },
          { ...tool('2'), toolName: 'tool_search' },
        ],
      },
      {
        plan: undefined,
        sources: [],
        executions: [tool('1'), { ...tool('2'), status: 'failed' as const }],
      },
      { activityStatus: 'waiting_for_user' as const },
      { activeInterrupt: { kind: 'approval', id: 'int-1' } as never },
    ])
      expect(openPolicy({ ...w, ...patch })).toBeUndefined();
  });
  it('does not raise a background panel, or replay a snapshot as a new activity', () => {
    const s = session();
    expect(reconcilePanel(s, s, 'tool', false).panel).toBeUndefined();
    expect(reconcilePanel(s, s, 'snapshot', true).panel).toBeUndefined();
  });
  it('respects a close until the next run, including a late file', () => {
    const s = changePanel(open(session()), { type: 'close' });
    const closed = open({ ...s, workbench: { ...research(), artifacts: [file('x')] } });
    expect(visibleWorkbench(closed)?.open).toBe(false);
    expect(visibleWorkbench(changePanel(closed, { type: 'open' }))?.open).toBe(true);
    expect(startRun(closed, 'C').panel).toBeUndefined();
  });
  it('keeps A pinned across B plan, tool and terminal updates, then returns to B', () => {
    let s = changePanel(session(), pin);
    for (const update of ['plan', 'tool', 'snapshot', 'completed'] as const) {
      s = reconcilePanel(
        s,
        {
          ...s,
          workbench: { ...research(), executions: [tool('1'), tool('2'), tool('3'), tool('3')] },
        },
        update,
        true,
      );
      expect(visibleWorkbench(s)?.runId).toBe('A');
      expect(s.workbench?.runId).toBe('B');
      expect(resumeLabel(s)).toBe('回到最新 · 1 条新活动');
    }
    const current = changePanel(s, { type: 'latest' });
    expect(visibleWorkbench(current)?.runId).toBe('B');
    expect(resumeLabel(current)).toBeUndefined();
    expect(changePanel(s, { type: 'close' }).autoOpenSuppressedRunIds).toEqual(['B']);
  });
  it('keeps explicit file selection across tool updates and offers new output', () => {
    const w = { ...research(), artifacts: [file('old', 'A')] };
    const s = changePanel(session(w), {
      type: 'focus',
      target: { kind: 'artifact', runId: 'B', artifactId: 'old' },
    });
    const next = reconcilePanel(
      s,
      { ...s, workbench: { ...w, artifacts: [...w.artifacts, file('new')] } },
      'tool',
      true,
    );
    expect(visibleWorkbench(next)).toMatchObject({
      activeView: 'deliverables',
      focusTarget: { artifactId: 'old' },
    });
    expect(resumeLabel(next)).toBe('查看新文件');
    expect(visibleWorkbench(changePanel(next, { type: 'latest' }))?.focusTarget).toMatchObject({
      artifactId: 'new',
    });
  });
  it('filters previous runs, stale versions, failed and deleted files', () => {
    const w: WorkbenchState = {
      ...research(),
      artifacts: [
        file('old', 'A'),
        file('new'),
        { ...file('v1'), isCurrent: false },
        { ...file('failed'), status: 'failed' },
        { ...file('gone'), status: 'deleted' },
      ],
    };
    expect(runOutputs(w).map((a) => a.artifactId)).toEqual(['new']);
    expect(visibleWorkbench(open(session(w)))?.focusTarget).toMatchObject({ artifactId: 'new' });
  });
  it('keeps the first preview stable until completion then lists independent results', () => {
    const s = open(session({ ...research(), artifacts: [file('1')] }));
    const next = open({ ...s, workbench: { ...research(), artifacts: [file('1'), file('2')] } });
    expect(next.panel?.focusTarget).toMatchObject({ artifactId: '1' });
    expect(reconcilePanel(next, next, 'completed', true).panel?.thisRunOnly).toBe(true);
  });
  it('pairs only an explicitly associated PPT preview', () => {
    const w: WorkbenchState = {
      ...research(),
      executions: [
        {
          ...tool('1'),
          toolName: 'ppt_export',
          artifactId: 'slides',
          previewArtifactId: 'preview',
        },
      ],
      artifacts: [
        { ...file('slides'), fileKind: 'pptx' },
        { ...file('preview'), fileKind: 'html' },
        { ...file('other'), fileKind: 'html' },
      ],
    };
    expect(runOutputs(w).map((f) => f.artifactId)).toEqual(['slides', 'other']);
  });
  it('persists only identifiers, isolates users and drops invalid selection', () => {
    const s = changePanel(session(), pin);
    savePanel('u', 's', s);
    expect(JSON.stringify(sessionStorage)).not.toContain('private');
    expect(restorePanel('other', 's', session()).panel).toBeUndefined();
    expect(restorePanel('u', 's', session()).panel?.viewingRunId).toBe('A');
    expect(restorePanel('u', 's', { ...session(), conversation: [] }).panel).toBeUndefined();
    clearPanels('u');
    expect(sessionStorage.length).toBe(0);
  });
  it('continues if storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('off');
    });
    const s = session();
    expect(restorePanel('u', 's', s)).toBe(s);
  });
  it('keeps both columns readable on a laptop', () => {
    for (const width of [860, 1028, 1114, 1668]) {
      const { min, max } = panelBounds(width);
      expect(min).toBeLessThanOrEqual(max + 0.001);
      expect((min * width) / 100).toBeGreaterThanOrEqual(419.99);
      expect(((100 - max) * width) / 100).toBeGreaterThanOrEqual(439.99);
    }
  });
});

describe('workspace focus', () => {
  it('keeps resident focus across unrelated work, pins one call and resumes the live space', () => {
    let s = changePanel(session(), { type: 'scope', scope: { kind: 'resident', id: 0 } });
    const update = (calls: ToolCallView[]) =>
      reconcilePanel(s, { ...s, workbench: { ...research(), executions: calls } }, 'tool', true);
    const select = () => visibleWorkbench(s)?.focusTarget;
    expect(select()).toMatchObject({ toolCallId: '1' });
    const fresh = { ...tool('1'), toolCallId: 'new' };
    s = update([tool('1'), fresh, tool('2')]);
    expect(select()).toMatchObject({ toolCallId: 'new' });
    s = changePanel(s, {
      type: 'focus',
      target: { kind: 'tool_call', runId: 'B', stepId: '1', toolCallId: '1' },
    });
    s = update([tool('1'), fresh, tool('2'), tool('3')]);
    expect(select()).toMatchObject({ toolCallId: '1' });
    expect(visibleWorkbench(s)?.scope).toBeUndefined();
    s = changePanel(s, { type: 'latest' });
    expect(visibleWorkbench(s)).toMatchObject({ activeView: 'tool_results', followMode: 'auto' });
    expect(select()).toBeUndefined();
  });
  it('keeps a selected resident record pinned across new calls and session restore', () => {
    const scope = { kind: 'resident', id: 0, toolCallId: '1' } as const;
    const pinned = changePanel(session(), { type: 'scope', scope });
    const executions = [tool('1'), tool('2'), { ...tool('1'), toolCallId: 'new' }];
    const next = reconcilePanel(
      pinned,
      { ...pinned, workbench: { ...research(), executions } },
      'tool',
      true,
    );
    expect(visibleWorkbench(next)?.focusTarget).toMatchObject({ toolCallId: '1' });
    savePanel('demo', 'reader', next);
    const restored = restorePanel('demo', 'reader', { ...next, panel: undefined });
    expect(visibleWorkbench(restored)?.scope).toEqual(scope);
    expect(visibleWorkbench(restored)?.focusTarget).toMatchObject({ toolCallId: '1' });
    expect(visibleWorkbench(changePanel(restored, { type: 'latest' }))?.scope).toBeUndefined();
    clearPanels('demo', 'reader');
  });

  it('migrates building bookmarks to their resident and restores old town sessions', () => {
    sessionStorage.setItem(
      'pipishrimp.wb.v1.demo:s',
      JSON.stringify({
        viewingRunId: 'B',
        open: true,
        followMode: 'pinned',
        activeView: 'tool_results',
        scope: { kind: 'building', id: 0 },
      }),
    );
    expect(visibleWorkbench(restorePanel('demo', 's', session()))?.scope).toEqual({
      kind: 'resident',
      id: 0,
    });
    sessionStorage.setItem(
      'pipishrimp.wb.v1.demo:s',
      JSON.stringify({ viewingRunId: 'B', open: true, followMode: 'pinned', activeView: 'town' }),
    );
    expect(visibleWorkbench(restorePanel('demo', 's', session()))).toMatchObject({
      activeView: 'tool_results',
      followMode: 'auto',
    });
  });
  it('counts overlapping execution intervals even when SSE arrives sequentially', () => {
    const calls = [0, 10, 20, 100].map((ms, i) => ({
      ...tool(String(i)),
      startedAt: new Date(ms).toISOString(),
      durationMs: 100,
    }));
    expect(projectTown({ ...research(), executions: calls }).peak).toBe(3);
  });

  it('follows the current run across pinned history, new outputs and a new run', () => {
    const s = session();
    const past = changePanel(s, { type: 'focus', target: { kind: 'activity', runId: 'A' } });
    const town = changePanel(past, { type: 'tab', view: 'tool_results' });
    expect(visibleWorkbench(town)).toMatchObject({
      runId: 'B',
      activeView: 'tool_results',
      open: true,
    });
    const completed = reconcilePanel(
      town,
      {
        ...town,
        workbench: { ...research(), artifacts: [file('b')], activityStatus: 'completed' },
      },
      'completed',
      true,
    );
    expect(visibleWorkbench(completed)?.activeView).toBe('tool_results');
    expect(resumeLabel(completed)).toBeUndefined();
    const next = startRun(completed, 'C');
    expect(visibleWorkbench(next)).toMatchObject({
      runId: 'C',
      activeView: 'tool_results',
      open: true,
      executions: [],
    });
    expect(next.panel?.viewingRunId).toBe('C');
    expect(session().panel).toBeUndefined();
  });

  it('releases tool and resident pins before the next run receives its first event', () => {
    const previous = session();
    for (const pinned of [
      changePanel(previous, pin),
      changePanel(previous, { type: 'scope', scope: { kind: 'resident', id: 0, toolCallId: '1' } }),
      changePanel(previous, { type: 'focus', target: { ...pin.target, runId: 'B' } }),
    ]) {
      const next = startRun(pinned, 'C');
      const view = visibleWorkbench(next);
      expect(view).toMatchObject({
        runId: 'C',
        open: true,
        activeView: 'tool_results',
        followMode: 'auto',
        activityStatus: 'running',
        executions: [],
        sources: [],
      });
      expect(view?.focusTarget).toBeUndefined();
      expect(view?.scope).toBeUndefined();
      expect(resumeLabel(next)).toBeUndefined();
    }
  });

  it('returns to the desk on the active historical run without jumping to the latest run', () => {
    const past = changePanel(session(), { type: 'focus', target: { kind: 'activity', runId: 'A' } });
    const returnedPast = changePanel(past, { type: 'desk' });
    expect(visibleWorkbench(returnedPast)).toMatchObject({
      runId: 'A',
      activeView: 'tool_results',
      followMode: 'pinned',
      open: true,
    });
    expect(visibleWorkbench(returnedPast)?.scope).toBeUndefined();
    expect(visibleWorkbench(returnedPast)?.focusTarget).toBeUndefined();

    const scopedCurrent = changePanel(session(), {
      type: 'scope',
      scope: { kind: 'resident', id: 2 },
    });
    const returnedCurrent = changePanel(scopedCurrent, { type: 'desk' });
    expect(visibleWorkbench(returnedCurrent)).toMatchObject({
      runId: 'B',
      activeView: 'tool_results',
      followMode: 'auto',
      open: true,
    });
    expect(visibleWorkbench(returnedCurrent)?.scope).toBeUndefined();
  });

  it('restores resident id 6 (阿启) and rejects out-of-range resident ids', () => {
    const scoped = changePanel(session(), {
      type: 'scope',
      scope: { kind: 'resident', id: 6, toolCallId: '1' },
    });
    savePanel('demo', 'mcp', scoped);
    expect(visibleWorkbench(restorePanel('demo', 'mcp', session()))?.scope).toEqual({
      kind: 'resident',
      id: 6,
      toolCallId: '1',
    });

    sessionStorage.setItem(
      'pipishrimp.wb.v1.demo:bad-scope',
      JSON.stringify({
        viewingRunId: 'B',
        open: true,
        followMode: 'pinned',
        activeView: 'tool_results',
        scope: { kind: 'resident', id: 7 },
      }),
    );
    expect(visibleWorkbench(restorePanel('demo', 'bad-scope', session()))?.scope).toBeUndefined();
  });

  it('distinguishes a new run on reload from looking back during the same run', () => {
    const pinned = changePanel(session(), pin);
    savePanel('test', 'one', pinned);
    const next = startRun(session(), 'C');
    for (const current of [session(), next]) {
      const expected = current === next ? 'C' : 'A';
      expect(visibleWorkbench(reconcilePanel(pinned, current, 'restore', false))?.runId).toBe(
        expected,
      );
      expect(visibleWorkbench(restorePanel('test', 'one', current))?.runId).toBe(expected);
    }
  });

  it('can open before the first tool and restore only in the selected session', () => {
    const s = session({ ...research(), executions: [], sources: [] });
    const opened = changePanel(s, { type: 'open' });
    expect(visibleWorkbench(opened)).toMatchObject({ open: true, activeView: 'tool_results' });
    savePanel('town-user', 'one', opened);
    expect(restorePanel('town-user', 'two', s).panel).toBeUndefined();
    expect(restorePanel('town-user', 'one', s).panel?.activeView).toBe('tool_results');
    clearPanels('town-user');
  });
});

describe('town projection', () => {
  it('merges parallel work and ignores foreign runs', () => {
    const running = { ...tool('1'), status: 'running' as const };
    const w = {
      ...research(),
      executions: [running, { ...running, toolCallId: 'other' }, { ...running, runId: 'A' }],
    };
    const a = projectTown(w);
    expect(a.people[0]?.message).toBe('搜索网页 ×2');
    expect(a.people[0]?.tool?.toolCallId).toBe('other');
    expect(projectTown({ ...w, activityStatus: 'paused' }).people.every((p) => !p.working)).toBe(
      true,
    );
    expect(projectTown({ ...w, activityStatus: 'waiting_for_user' }).people[5]?.detail).toBe(
      '等待你确认',
    );
  });
  it('counts live versions once and excludes files from other runs', () => {
    const w = {
      ...research(),
      artifacts: [
        file('old', 'A'),
        { ...file('v1'), seriesId: 'report' },
        { ...file('v2'), seriesId: 'report' },
      ],
    };
    expect(projectTown(w).fileCount).toBe(1);
    expect(projectTown(w).people[4]?.output).toBe(true);
    expect(projectTown({ ...w, artifacts: [file('old', 'A')] }).people[4]?.output).toBe(false);
  });
  it('reports failures without claiming that work is still running', () => {
    const { people } = projectTown({
      ...research(),
      activityStatus: 'completed',
      executions: [{ ...tool('3'), toolName: 'bash', status: 'failed' }],
    });
    expect(people[2]?.detail).toBe('调用失败 · 执行命令');
    expect(people.every((p) => !p.working)).toBe(true);
  });
});

describe('town motion', () => {
  const start = projectTown({ ...research(), executions: [] });
  it('routes tool discovery and external calls to 阿启 while keeping web_search on 小麦', () => {
    const { people } = projectTown({
      ...research(),
      executions: [
        { ...tool('0'), toolName: 'web_search' },
        { ...tool('1'), toolName: 'tool_search' },
        { ...tool('2'), toolName: 'mcp__tushareMcp__index_daily' },
      ],
    });
    expect(people[0]?.action).toBe('搜索网页');
    expect(people[6]?.history.map((t) => t.toolCallId)).toEqual(['1', '2']);
    expect(people[6]?.action).toBe('查询行情');
    expect(people[5]?.tool).toBeUndefined();
  });
  it.each([
    ['mcp__tinyfish__search', 6],
    ['mcp__docs__readPage', 6],
    ['mcp__quotes__daily', 6],
    ['mcp__tushareMcp__moneyflow', 6],
    ['mcp__tushareMcp__trade_cal', 6],
    ['mcp__postgres__execute_sql', 6],
    ['mcp__art__generate-image', 6],
    ['mcp__drive__upload_file', 6],
    ['mcp__other__ping', 6],
    ['external_tool', 6],
  ] as const)('assigns %s consistently while running and in history', (toolName, id) => {
    for (const status of ['running', 'completed'] as const) {
      const t = { ...tool('m'), toolName, status };
      const { people } = projectTown({ ...research(), executions: [t], activityStatus: status });
      expect(people[id]?.tool).toBe(t);
      expect(people[id]?.working).toBe(status === 'running');
    }
  });
  it('returns to the relay hub before handing off a fast market result', () => {
    const step = createMotion(start);
    for (let i = 0; i < 50; i++) step(start, 0.1);
    const market = projectTown({
      ...research(),
      executions: [{ ...tool('a'), toolName: 'mcp__tushareMcp__index_daily' }],
    });
    const frames = Array.from({ length: 85 }, () => step(market, 0.1));
    const desk = frames.findIndex(
      (f) => f[6]?.x === 972 && f[6]?.y === 558 && f[6].hint === '查询行情完成',
    );
    expect(desk).toBeGreaterThan(0);
    expect(frames.findIndex((f) => f[6]?.hint === '交结果')).toBeGreaterThan(desk + 8);
    expect(frames.some((f) => f[5]?.prop === 6)).toBe(true);
  });
  it('walks to a meeting and transfers the prop only once for a burst of searches', () => {
    const step = createMotion(start);
    const ticks = Array.from({ length: 150 }, (_, i) =>
      step(
        projectTown({
          ...research(),
          executions: [{ ...tool('1'), toolCallId: String(Math.min(i, 30)) }],
        }),
        0.05,
      ),
    );
    expect(ticks[2]?.[0]).toMatchObject({ moving: false, hint: '搜索网页完成' });
    expect(ticks[21]?.[0]?.moving).toBe(true);
    expect(ticks[52]?.[0]).toMatchObject({ direction: 'east', prop: 0, hint: '交资料' });
    expect(ticks[52]?.[5]).toMatchObject({ direction: 'west', hideBubble: true });
    expect(ticks[70]?.[5]).toMatchObject({ prop: 0, hint: '收到啦' });
    expect(ticks[70]?.[0]?.prop).toBeUndefined();
    expect(ticks.slice(95).every((f) => f[5]?.prop !== 0)).toBe(true);
  });
  it('counts out-of-order completions exactly once and batches them at the desk', () => {
    const step = createMotion(start);
    const batch = (done: number) =>
      projectTown({
        ...research(),
        executions: ['a', 'b', 'c'].map((id, i) => ({
          ...tool(id),
          toolName: 'web_search',
          status: i >= 3 - done ? 'completed' : 'running',
        })),
      });
    for (let i = 1; i <= 3; i++) {
      const snapshot = batch(i);
      expect(snapshot.people[0]?.completed).toBe(i);
      step(snapshot, 0.1);
    }
    const ticks = Array.from({ length: 100 }, () => step(batch(3), 0.1));
    expect(ticks[0]?.[0]?.hint).toBe('累计完成 3 项');
    expect(ticks.some((f) => f[0]?.hint === '汇总 3 项')).toBe(true);
    expect(ticks.slice(50).every((f) => f[5]?.prop !== 0)).toBe(true);
  });
  it('keeps an in-progress handoff when a file appears and finishes both after the run', () => {
    const step = createMotion(start);
    const work = projectTown({ ...research(), executions: [tool('1')] });
    for (let i = 0; i < 23; i++) step(work, 0.1);
    const done = projectTown({
      ...research(),
      executions: [tool('1')],
      artifacts: [file('pdf')],
      activityStatus: 'completed',
    });
    const ticks = Array.from({ length: 160 }, () => step(done, 0.1));
    expect(ticks[0]?.[0]?.hint).toBe('交资料');
    expect(ticks[0]?.[3]?.hint).toBe('送文件');
    expect(ticks.some((f) => f[5]?.prop === 0)).toBe(true);
    expect(ticks.some((f) => f[4]?.prop === 4 && f[4]?.hint === '收到啦')).toBe(true);
    expect(ticks.at(-1)).toEqual(createMotion(done)(done, 0.1));
  });
  it('retains new work after a swap but expires stale batches without replay', () => {
    const calls = (ids: string[]) =>
      projectTown({
        ...research(),
        executions: ids.map((id) => ({ ...tool(id), toolName: 'web_search' })),
      });
    const step = createMotion(start);
    const first = calls(['first']);
    for (let i = 0; i < 34; i++) step(first, 0.1);
    const next = calls(['first', 'second']);
    const ticks = Array.from({ length: 120 }, () => step(next, 0.1));
    expect(ticks[0]?.[5]?.prop).toBe(0);
    expect(ticks.slice(40).some((f) => f[5]?.prop === 0)).toBe(true);
    const long = projectTown({
      ...research(),
      executions: [tool('1'), { ...tool('1'), toolCallId: 'slow', status: 'running' }],
    });
    const expire = createMotion(start);
    for (let i = 0; i < 120; i++) expire(long, 0.1);
    const failed = projectTown({
      ...research(),
      executions: [tool('1'), { ...tool('1'), toolCallId: 'slow', status: 'failed' }],
    });
    expect(
      Array.from({ length: 80 }, () => expire(failed, 0.1)).every((f) => f[5]?.prop !== 0),
    ).toBe(true);
  });
  it('walks residents smoothly back home on pause or waiting and never hands off failed results', () => {
    const step = createMotion(start);
    const out = step(start, 0.5);
    expect(out[0]?.moving).toBe(true);
    const pausedTick = step({ ...start, live: false }, 0.1);
    expect(pausedTick[0]?.moving).toBe(true);
    expect(pausedTick[0]?.settling).toBe(true);
    const settled = Array.from({ length: 40 }, () => step({ ...start, live: false }, 0.1)).at(-1)!;
    expect(settled[0]).toMatchObject({ x: 452, y: 339, moving: false, direction: 'south' });
    expect(settled[0]?.settling).toBeUndefined();

    const failed = projectTown({ ...research(), executions: [{ ...tool('1'), status: 'failed' }] });
    expect(step(failed, 0.1)[0]?.hint).toBe('调用失败');
    expect(Array.from({ length: 50 }, () => step(failed, 0.1)).every((f) => f[5]?.prop !== 0)).toBe(
      true,
    );
  });

  it('dispatches delivery from the actual producer (e.g. 阿森 via bash) to 阿枫', () => {
    const initial = projectTown({ ...research(), executions: [], artifacts: [] });
    const step = createMotion(initial);
    const produced = projectTown({
      ...research(),
      executions: [
        { ...tool('b1'), toolName: 'bash', status: 'completed', artifactId: 'xlsx-1' },
      ],
      artifacts: [file('xlsx-1')],
    });
    expect(produced.deliveries).toEqual([{ id: 'file:xlsx-1', from: 2 }]);
    const ticks = Array.from({ length: 160 }, () => step(produced, 0.1));
    expect(ticks.some((f) => f[2]?.hint === '交结果' && f[2]?.x === 373 && f[2]?.y === 239)).toBe(
      true,
    );
    expect(ticks.some((f) => f[4]?.hint === '收到啦' && f[4]?.prop === 4)).toBe(true);
  });

  it('does not hijack a delivering resident into a report meeting mid-trip', () => {
    const initial = projectTown({ ...research(), executions: [], artifacts: [] });
    const step = createMotion(initial);
    // Start 小麦's report first so 阿森's report batch waits at desk (>= 0.85s),
    // then trigger 阿森's delivery while 小麦's report finishes and cooldown clears mid-trip.
    const wheatDone = projectTown({
      ...research(),
      executions: [{ ...tool('s1'), toolName: 'web_search', status: 'completed' }],
    });
    const ticks: ReturnType<typeof step>[] = [];
    for (let i = 0; i < 10; i++) ticks.push(step(wheatDone, 0.1));
    const asenReportQueued = projectTown({
      ...research(),
      executions: [
        { ...tool('s1'), toolName: 'web_search', status: 'completed' },
        { ...tool('b0'), toolName: 'bash', status: 'completed' },
      ],
    });
    for (let i = 0; i < 10; i++) ticks.push(step(asenReportQueued, 0.1));
    const asenDelivering = projectTown({
      ...research(),
      executions: [
        { ...tool('s1'), toolName: 'web_search', status: 'completed' },
        { ...tool('b0'), toolName: 'bash', status: 'completed' },
        { ...tool('b1'), toolName: 'bash', status: 'completed', artifactId: 'xlsx-1' },
      ],
      artifacts: [file('xlsx-1')],
    });
    for (let i = 0; i < 180; i++) ticks.push(step(asenDelivering, 0.1));

    // Assert 阿森 never teleports between consecutive ticks (step distance <= speed * dt + epsilon).
    for (let i = 1; i < ticks.length; i++) {
      const prev = ticks[i - 1]![2]!;
      const curr = ticks[i]![2]!;
      expect(Math.hypot(curr.x - prev.x, curr.y - prev.y)).toBeLessThanOrEqual(14.5);
    }
    // 阿森 completes delivery to 阿枫 at [373, 239] without being hijacked to 小满 [583, 239] mid-trip.
    const deliveryIdx = ticks.findIndex(
      (f) => f[2]?.hint === '交结果' && f[2]?.x === 373 && f[2]?.y === 239,
    );
    expect(deliveryIdx).toBeGreaterThan(-1);
    const hijackedBeforeDelivery = ticks
      .slice(0, deliveryIdx)
      .some((f) => f[2]?.hint === '交结果' && f[2]?.x === 583 && f[2]?.y === 239);
    expect(hijackedBeforeDelivery).toBe(false);
  });
  it('finishes delivery after completion without replaying it on history open', () => {
    const step = createMotion(start);
    const done = projectTown({
      ...research(),
      artifacts: [file('brief')],
      activityStatus: 'completed',
    });
    const ticks = Array.from({ length: 180 }, () => step(done, 0.1));
    expect(ticks.some((f) => f[3]?.hint === '交文件' && f[3]?.prop === 4)).toBe(true);
    expect(ticks.some((f) => f[4]?.hint === '收到啦' && f[4]?.prop === 4)).toBe(true);
    expect(ticks.at(-1)).toEqual(createMotion(done)(done, 0.1));
  });
});
