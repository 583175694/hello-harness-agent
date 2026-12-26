import type { AgentUiState, WorkbenchFocusTarget, WorkbenchState, WorkspaceView } from './types';
import { byRun, hasContent, runOutputs } from './workbench-selection';
import { active, assignment } from '../components/town/projection';
import { openPolicy } from './workbench-open-policy';

export type SpaceScope = { kind: 'resident'; id: number; toolCallId?: string };
export type SpaceState = WorkbenchState & { scope?: SpaceScope };
export type Panel = Pick<WorkbenchState, 'open' | 'activeView' | 'followMode' | 'focusTarget'> & {
  scope?: SpaceScope;
  viewingRunId: string;
  openedFor?: string;
  seenCalls?: string[];
  seenFiles?: string[];
  baselineRun?: string;
  thisRunOnly?: boolean;
};
export type WebSession = AgentUiState & { panel?: Panel };
export type PanelAction =
  | { type: 'open' | 'close' | 'latest' | 'all' | 'desk' }
  | { type: 'scope'; scope: SpaceScope }
  | { type: 'tab'; view: WorkspaceView }
  | { type: 'focus'; target: WorkbenchFocusTarget };

function initial(w: WorkbenchState): Panel {
  return {
    viewingRunId: w.runId,
    open: w.open,
    activeView: w.activeView,
    followMode: w.followMode,
    focusTarget: w.focusTarget,
  };
}

function follow(w: WorkbenchState, view: WorkspaceView, openedFor?: string): Panel {
  const files = view === 'deliverables' ? runOutputs(w) : [];
  return {
    open: true,
    viewingRunId: w.runId,
    openedFor,
    followMode: 'auto',
    activeView: view,
    thisRunOnly: files.length > 1,
    focusTarget:
      files.length === 1
        ? { kind: 'artifact', artifactId: files[0]!.artifactId, runId: w.runId }
        : undefined,
  };
}

export function visibleWorkbench(s: WebSession): SpaceState | undefined {
  const p = s.panel;
  const current = s.workbench;
  if (!p) return current;
  const w = byRun(s, p.viewingRunId) ?? current;
  if (!w) return;
  const files = current?.artifacts ?? w.artifacts;
  const series = current?.artifactSeries ?? w.artifactSeries;
  let target = p.focusTarget;
  if (target?.kind === 'artifact') {
    const id = target.artifactId;
    if (
      !files?.some((a) => a.artifactId === id && a.status !== 'deleted') &&
      !series?.some((s) => s.versions.some((a) => a.artifactId === id && a.status !== 'deleted'))
    )
      target = undefined;
  } else if (target?.runId !== w.runId) target = undefined;
  if (p.scope) {
    const calls = w.executions.filter(
      (t) => t.runId === w.runId && assignment(t)[0] === p.scope?.id,
    );
    const { toolCallId } = p.scope;
    const tool =
      calls.find((t) => t.toolCallId === toolCallId) ?? calls.findLast(active) ?? calls.at(-1);
    target = tool
      ? { kind: 'tool_call', runId: w.runId, toolCallId: tool.toolCallId, stepId: tool.stepId }
      : undefined;
  }
  return {
    ...w,
    artifacts: files,
    artifactSeries: series,
    open: p.open,
    activeView: p.activeView,
    scope: p.scope,
    followMode: p.followMode,
    focusTarget: target,
  };
}

function baseline(w?: WorkbenchState) {
  return {
    baselineRun: w?.runId,
    seenCalls: w?.executions.map((t) => t.toolCallId),
    seenFiles: w && runOutputs(w).map((a) => a.artifactId),
  };
}

export function changePanel(s: WebSession, action: PanelAction): WebSession {
  const w = s.workbench;
  if (!w) {
    const history = action.type === 'focus' ? byRun(s, action.target.runId) : undefined;
    if (!history) return s;
    return changePanel({ ...s, workbench: history }, action);
  }
  const p = s.panel ?? initial(w);
  const viewed = visibleWorkbench(s) ?? w;
  const run = s.activeRunId ?? w.runId;
  if (action.type === 'close')
    return { ...s, panel: { ...p, open: false }, autoOpenSuppressedRunIds: [run] };
  if (action.type === 'open') {
    if (!hasContent(w)) return { ...s, panel: follow(w, 'tool_results') };
    if (!s.panel && runOutputs(w).length) return { ...s, panel: follow(w, 'deliverables') };
    return { ...s, panel: { ...p, open: true } };
  }
  if (action.type === 'desk') {
    if (p.viewingRunId !== w.runId) {
      return {
        ...s,
        panel: {
          ...baseline(w),
          viewingRunId: p.viewingRunId,
          openedFor: p.openedFor,
          open: true,
          activeView: 'tool_results',
          followMode: 'pinned',
        },
      };
    }
    return { ...s, panel: follow(w, 'tool_results', p.openedFor) };
  }
  if (
    (action.type === 'tab' && action.view === 'tool_results') ||
    (action.type === 'latest' && p.activeView === 'tool_results')
  )
    return { ...s, panel: follow(w, 'tool_results', p.openedFor) };
  if (action.type === 'scope')
    return {
      ...s,
      panel: {
        ...baseline(w),
        viewingRunId: viewed.runId,
        openedFor: p.openedFor,
        open: true,
        activeView: 'tool_results',
        followMode: 'pinned',
        scope: action.scope,
      },
    };
  if (action.type === 'latest')
    return {
      ...s,
      panel: follow(
        w,
        runOutputs(w).length && (w.activityStatus === 'completed' || hasNewFile(w, p))
          ? 'deliverables'
          : 'tool_results',
        p.openedFor,
      ),
    };
  const target = action.type === 'focus' ? action.target : undefined;
  const view =
    action.type === 'tab'
      ? action.view
      : action.type === 'focus' && target?.kind !== 'artifact' && target?.kind !== 'report'
        ? 'tool_results'
        : 'deliverables';
  const last = viewed.executions.at(-1);
  const viewingRunId = target?.runId ?? viewed.runId;
  return {
    ...s,
    panel: {
      ...baseline(w),
      open: true,
      activeView: view,
      followMode: 'pinned',
      viewingRunId,
      openedFor: p.openedFor,

      focusTarget:
        target ??
        (view === 'tool_results' && last
          ? {
              kind: 'tool_call',
              runId: viewingRunId,
              toolCallId: last.toolCallId,
              stepId: last.stepId,
            }
          : undefined),
    },
  };
}

function hasNewFile(w: WorkbenchState, p: Panel) {
  return Boolean(
    p.seenFiles &&
    runOutputs(w).some((a) => p.baselineRun !== w.runId || !p.seenFiles?.includes(a.artifactId)),
  );
}

export function resumeLabel(s: WebSession): string | undefined {
  const w = s.workbench,
    p = s.panel;
  if (!p?.open || p.followMode !== 'pinned' || !w) return;
  const changed = p.baselineRun !== w.runId;
  const newFile = hasNewFile(w, p);
  const count = new Set(
    w.executions
      .filter((t) => changed || !p.seenCalls?.includes(t.toolCallId))
      .map((t) => t.toolCallId),
  ).size;
  if (newFile && w.activityStatus === 'completed') return '查看本次成果';
  if (newFile) return '查看新文件';
  if (count && p.seenCalls) return '回到最新 · ' + count + ' 条新活动';
  if (p.viewingRunId !== w.runId && hasContent(w)) return '查看最新记录';
  if (p.activeView === 'deliverables' && s.activeRunId && w.executions.length) return '回到最新';
}

export type Update = 'start' | 'snapshot' | 'tool' | 'plan' | 'completed' | 'restore';
export function reconcilePanel(
  prev: WebSession,
  next: WebSession,
  update: Update,
  canOpen: boolean,
): WebSession {
  const w = next.workbench;
  let p = prev.panel;
  if (!w) return { ...next, panel: p };
  // Pins protect reading within a turn, including a deliberate look back at history.
  // A newly started run takes over an open workspace before its first tool arrives.
  const newRun = update === 'start' || (update === 'restore' && prev.workbench?.runId !== w.runId);
  if (p?.open && p.activeView === 'tool_results' && (newRun || p.followMode === 'auto'))
    return {
      ...next,
      panel: !newRun && p.viewingRunId === w.runId ? p : follow(w, 'tool_results', w.runId),
    };
  if (p && (!p.open || p.followMode === 'auto') && p.viewingRunId !== w.runId) p = undefined;
  if (p && p.viewingRunId !== w.runId && !byRun(next, p.viewingRunId)) p = undefined;
  if (p?.followMode === 'pinned' && p.baselineRun !== w.runId) p = { ...p, ...baseline(w) };
  if (
    p?.followMode === 'pinned' &&
    update === 'snapshot' &&
    prev.workbench?.executions.length === 0 &&
    p.seenCalls?.length === 0
  )
    p = { ...p, ...baseline(w) };
  const keep = { ...next, panel: p };
  if (
    !canOpen ||
    next.activeInterrupt ||
    w.activeInterrupt ||
    w.activityStatus === 'waiting_for_user' ||
    p?.followMode === 'pinned' ||
    update === 'restore' ||
    update === 'start'
  )
    return keep;
  const finished =
    update === 'completed' || (update === 'snapshot' && w.activityStatus === 'completed');
  if (finished && p?.open && runOutputs(w).length)
    return { ...keep, panel: follow(w, 'deliverables', p.openedFor) };
  if (update !== 'tool' && update !== 'plan') return keep;
  const view = openPolicy(w);
  if (
    !view ||
    (!p?.open && (p?.openedFor === w.runId || next.autoOpenSuppressedRunIds?.includes(w.runId)))
  )
    return keep;
  if (p?.open && (p.activeView === 'deliverables' || view === 'tool_results')) return keep;
  return { ...keep, panel: follow(w, view, w.runId) };
}

export function startRun(s: WebSession, runId: string): WebSession {
  const old = s.workbench;
  const workbench: WorkbenchState = {
    runId,
    title: '执行详情',
    subtitle: '',
    activityStatus: 'running',
    activeView: 'tool_results',
    open: false,
    followMode: 'auto',
    executions: [],
    sources: [],
    artifacts: old?.artifacts,
    artifactSeries: old?.artifactSeries,
  };
  return reconcilePanel(
    s,
    {
      ...s,
      workbench,
      activeRunId: runId,
      activeInterrupt: undefined,
      autoOpenSuppressedRunIds: [],
    },
    'start',
    false,
  );
}
