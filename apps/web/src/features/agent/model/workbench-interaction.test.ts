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
  it('requires plan, distinct successful calls and a readable passage', () => {
    const w = research();
    expect(openPolicy(w)).toBe('tool_results');
    for (const patch of [
      { plan: undefined },
      { sources: [] },
      { executions: [tool('1'), tool('1')] },
      { executions: [tool('1'), { ...tool('2'), status: 'failed' as const }] },
      { activityStatus: 'waiting_for_user' as const },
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
