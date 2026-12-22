import type { ToolCallView, WorkbenchFocusTarget } from '../model/types';
import { copyTextToClipboard } from '../../../lib/clipboard';

export interface SlotActions {
  openSource(toolCallId: string): void;
  openDetail(target: WorkbenchFocusTarget): void;
  copyText(text: string): Promise<void>;
}

export function createSlotActions(
  executions: ReadonlyArray<ToolCallView>,
  onFocusWorkbench: (target: WorkbenchFocusTarget) => void,
): SlotActions {
  return {
    openSource(toolCallId) {
      const tool = executions.find((e) => e.toolCallId === toolCallId);
      if (!tool) return;
      onFocusWorkbench({
        kind: 'tool_call',
        runId: tool.runId,
        stepId: tool.stepId,
        toolCallId: tool.toolCallId,
      });
    },
    openDetail(target) {
      onFocusWorkbench(target);
    },
    copyText(text) {
      return copyTextToClipboard(text);
    },
  };
}
