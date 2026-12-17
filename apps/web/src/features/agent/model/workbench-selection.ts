import type { ArtifactRef } from '@harness/agent-protocol';
import type { AgentUiState, WorkbenchState } from './types';

export function byRun(state: AgentUiState, runId?: string) {
  if (!runId || state.workbench?.runId === runId) return state.workbench;
  const item = state.conversation.find(
    (entry) => entry.kind === 'assistant' && entry.workbench?.runId === runId,
  );
  return item?.kind === 'assistant' ? item.workbench : undefined;
}

export function hasContent(w?: WorkbenchState) {
  return Boolean(
    w &&
    (w.executions.length ||
      w.sources.length ||
      w.artifacts?.length ||
      w.artifactSeries?.length ||
      w.report),
  );
}

// Session files include earlier turns and previous versions. Never infer ownership from array order.
export function runOutputs(w: WorkbenchState): ArtifactRef[] {
  const ids = new Set(w.executions.map((t) => t.artifactId));
  const previews = new Set(w.executions.map((t) => t.previewArtifactId));
  const current = new Map(w.artifactSeries?.map((s) => [s.seriesId, s.currentArtifactId]));
  const all = new Map(
    [...(w.artifacts ?? []), ...(w.artifactSeries?.flatMap((s) => s.versions) ?? [])].map((a) => [
      a.artifactId,
      a,
    ]),
  );
  return [...all.values()].filter(
    (a) =>
      a.status === 'ready' &&
      (a.runId ? a.runId === w.runId : ids.has(a.artifactId)) &&
      !(a.seriesId && current.has(a.seriesId)
        ? current.get(a.seriesId) !== a.artifactId
        : a.isCurrent === false) &&
      !(
        a.fileKind === 'html' &&
        (previews.has(a.artifactId) ||
          (a.sourceArtifactId && all.get(a.sourceArtifactId)?.fileKind === 'pptx'))
      ),
  );
}
