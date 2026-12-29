import { createContext } from 'react';
import type { SessionSummary } from '@harness/agent-protocol';

export type Target = { id: string; name: string; sessionId: string };
export const ProjectReplyTarget = createContext<Target | null>(null);

// Keep titles and IDs inside the tab. Only accept drops originating in this sidebar.
export const sessionMime = 'application/x-harness-session';
let dragging: { key: string; session: SessionSummary } | undefined;
export function sessionDrag(session: SessionSummary) {
  return {
    draggable: true,
    onDragStart: (event: React.DragEvent) => {
      dragging = { key: crypto.randomUUID(), session };
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(sessionMime, dragging.key);
    },
    onDragEnd: () => {
      dragging = undefined;
    },
  };
}
export function canDropSession(data: DataTransfer, projectId: string) {
  return !!dragging && dragging.session.projectId !== projectId && data.types.includes(sessionMime);
}
export function droppedSession(data: DataTransfer) {
  const source = dragging;
  dragging = undefined;
  return source && source.key === data.getData(sessionMime) ? source.session : undefined;
}
