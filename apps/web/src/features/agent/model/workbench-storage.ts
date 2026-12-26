import { residents } from '../components/town/projection';
import { changePanel, type Panel, type WebSession } from './workbench-interaction';
import { byRun } from './workbench-selection';

function prefix(user: string) {
  return 'pipishrimp.wb.v1.' + encodeURIComponent(user) + ':';
}

export function savePanel(user: string, id: string, state: WebSession) {
  const p = state.panel;
  const t = p?.focusTarget;
  try {
    if (!p) {
      sessionStorage.removeItem(prefix(user) + id);
      return;
    }
    sessionStorage.setItem(
      prefix(user) + id,
      JSON.stringify({
        scope: p.scope,
        currentRunId: state.workbench?.runId,
        viewingRunId: p.viewingRunId,
        open: p.open,
        activeView: p.activeView,
        followMode: p.followMode,
        artifact: t?.kind === 'artifact' ? t.artifactId : undefined,
        tool: t?.kind === 'tool_call' ? t.toolCallId : undefined,
        openedFor: p.openedFor,
        closedFor: state.autoOpenSuppressedRunIds?.at(-1),
        thisRunOnly: p.thisRunOnly,
      }),
    );
  } catch {
    /* Storage may be disabled. */
  }
}

export function restorePanel(user: string, id: string, s: WebSession): WebSession {
  try {
    const raw = sessionStorage.getItem(prefix(user) + id);
    if (!raw) return s;
    const x = JSON.parse(raw);
    const runId = x.viewingRunId;
    if (
      x.open === true &&
      x.activeView === 'tool_results' &&
      s.workbench &&
      typeof x.currentRunId === 'string' &&
      x.currentRunId !== s.workbench.runId
    ) {
      return changePanel(s, { type: 'tab', view: 'tool_results' });
    }
    if (typeof runId !== 'string' || !byRun(s, runId) || typeof x.open !== 'boolean') return s;
    const panel: Panel = {
      viewingRunId: runId,
      open: x.open,
      followMode: x.activeView !== 'town' && x.followMode === 'pinned' ? 'pinned' : 'auto',
      scope:
        x.activeView === 'tool_results' &&
        (x.scope?.kind === 'resident' || x.scope?.kind === 'building') &&
        Number.isInteger(x.scope.id) &&
        x.scope.id >= 0 &&
        x.scope.id < residents.length
          ? x.scope.kind === 'resident' && typeof x.scope.toolCallId === 'string'
            ? { kind: 'resident', id: x.scope.id, toolCallId: x.scope.toolCallId }
            : { kind: 'resident', id: x.scope.id }
          : undefined,
      activeView: x.activeView === 'deliverables' ? 'deliverables' : 'tool_results',
      thisRunOnly: x.thisRunOnly === true,
      openedFor: typeof x.openedFor === 'string' ? x.openedFor : undefined,
      focusTarget:
        typeof x.artifact === 'string'
          ? { kind: 'artifact', artifactId: x.artifact, runId }
          : typeof x.tool === 'string'
            ? { kind: 'tool_call', toolCallId: x.tool, stepId: x.tool, runId }
            : undefined,
    };
    if (panel.followMode === 'auto' && s.workbench?.runId !== runId) return s;
    return {
      ...s,
      panel,
      autoOpenSuppressedRunIds:
        typeof x.closedFor === 'string' && x.closedFor === s.workbench?.runId ? [x.closedFor] : [],
    };
  } catch {
    return s;
  }
}

export function clearPanels(user: string, id?: string) {
  try {
    const key = prefix(user);
    if (id) sessionStorage.removeItem(key + id);
    else
      for (const item of Object.keys(sessionStorage))
        if (item.startsWith(key)) sessionStorage.removeItem(item);
  } catch {
    /* optional cache */
  }
}
