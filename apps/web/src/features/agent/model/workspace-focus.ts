import { createContext } from 'react';
import type { SpaceState } from './workbench-interaction';
import { active } from '../components/town/projection';

// Single selection shared by the map, detailed result and conversation row.
export function focusedCall(state?: SpaceState) {
  if (!state?.open || state.activeView !== 'tool_results')
    return;
  const target = state.focusTarget;
  if (target?.kind === 'tool_call')
    return state.executions.find((t) => t.toolCallId === target.toolCallId);
  if (state.scope) return;
  if (target?.kind === 'source') {
    const ids = state.sources.find((s) => s.id === target.sourceId)?.toolCallIds;
    return state.executions.findLast((t) => ids?.includes(t.toolCallId));
  }
  return state.executions.findLast(active) ?? state.executions.at(-1);
}
export const WorkspaceCall = createContext<ReturnType<typeof focusedCall>>(undefined);
