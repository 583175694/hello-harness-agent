import type { WorkbenchState, WorkspaceView } from '../model/types';
import { AGENT_UI_COPY } from '../config/ui.constants';

const WORKBENCH_VIEW_ARIA_LABEL: Record<WorkspaceView, string> = {
  tool_results: AGENT_UI_COPY.workbenchTabLabels.toolResults,
  deliverables: AGENT_UI_COPY.workbenchTabLabels.deliverables,
};

export function workbenchAsideAriaLabel(
  state: Pick<WorkbenchState, 'activeView' | 'title'>,
): string {
  const viewLabel = WORKBENCH_VIEW_ARIA_LABEL[state.activeView];
  return state.title ? `${viewLabel} · ${state.title}` : viewLabel;
}

export function workbenchTablistAriaLabel(
  tabs: Array<{ id: WorkspaceView; label: string }>,
): string {
  return tabs.map((tab) => tab.label).join('、');
}
