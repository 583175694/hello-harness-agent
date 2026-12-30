import { createContext } from 'react';
import type { SessionSummary } from '@harness/agent-protocol';
import { projects } from '../../../api/projects';
import { toast } from '../../../components/ui/toast';

export async function performMoveSession(
  sessionId: string,
  targetProjectId: string | null,
  onMoved?: (sessionId: string, targetProjectId: string | null) => void,
): Promise<boolean> {
  try {
    const result = await projects.move(sessionId, targetProjectId);
    if (result.status === 'completed') {
      toast.success(targetProjectId ? '已移至项目' : '已从项目中移除');
      onMoved?.(sessionId, targetProjectId);
      return true;
    }
    toast.error('旧环境清理失败，归属暂未改变，请稍后重试。');
    return false;
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '项目加载失败');
    return false;
  }
}

export type Target = { id: string; name: string; sessionId: string; onOpenProject?: () => void };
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
      // Offset the preview so the destination folder remains visible under the pointer.
      if (event.dataTransfer.setDragImage) {
        const preview = document.createElement('div');
        preview.className = 'pw-session-drag-preview';
        preview.textContent = session.title;
        preview.setAttribute('aria-hidden', 'true');
        document.body.append(preview);
        event.dataTransfer.setDragImage(preview, -12, -20);
        requestAnimationFrame(() => preview.remove());
      }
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
