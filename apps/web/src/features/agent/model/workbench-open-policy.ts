import type { WorkbenchState } from './types';
import { runOutputs } from './workbench-selection';

export function openPolicy(w: WorkbenchState) {
  if (w.activeInterrupt || w.activityStatus === 'waiting_for_user') return;
  if (runOutputs(w).length) return 'deliverables';
  if ((w.plan?.plan.length ?? 0) < 2) return;
  const research = w.executions.filter(
    (e) => e.status === 'completed' && (e.toolName === 'web_search' || e.toolName === 'web_fetch'),
  );
  if (
    new Set(research.map((e) => e.toolCallId)).size >= 2 &&
    w.sources.some((s) => s.kind === 'fetched' && s.passages?.length)
  )
    return 'tool_results';
}
