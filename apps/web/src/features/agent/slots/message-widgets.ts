import type { MessageWidget } from '@harness/agent-protocol';
import { legacyMarketSlicesToWidgets } from '@harness/market/contracts';
import type { ToolCallView } from '../model/types';

export function collectMessageWidgets(executions: ReadonlyArray<ToolCallView>): MessageWidget[] {
  const completed = executions.filter((t) => t.status === 'completed');
  const widgets: MessageWidget[] = [];
  for (const tool of completed) {
    if (tool.widgets?.length) {
      widgets.push(...tool.widgets);
    } else if (tool.market) {
      widgets.push(
        ...legacyMarketSlicesToWidgets([{ market: tool.market, toolCallId: tool.toolCallId }]),
      );
    }
  }
  return widgets;
}
