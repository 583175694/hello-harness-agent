import { Suspense, useMemo } from 'react';
import type { MessageWidget } from '@harness/agent-protocol';
import { parseAnswerSlots } from '@harness/agent-conversation';
import { legacyMarketSlicesToWidgets } from '@harness/market/contracts';
import { MessageResponse } from '../../../components/ai-elements/message';
import type { ToolCallView, WorkbenchFocusTarget } from '../model/types';
import { createSlotActions } from './slot-actions';
import { SlotErrorBoundary, SlotFallbackCard } from './slot-error-boundary';
import { resolveSlotRenderer } from './slot-registry';
import { ensureDefaultSlotsRegistered } from './register-default-slots';

ensureDefaultSlotsRegistered();

export function collectMessageWidgets(executions: ReadonlyArray<ToolCallView>): MessageWidget[] {
  const completed = executions.filter((t) => t.status === 'completed');
  const widgets: MessageWidget[] = [];
  for (const tool of completed) {
    if (tool.widgets?.length) {
      widgets.push(...tool.widgets);
    } else if (tool.market) {
      widgets.push(...legacyMarketSlicesToWidgets([{ market: tool.market, toolCallId: tool.toolCallId }]));
    }
  }
  return widgets;
}

function SlotOutlet({
  widget,
  allWidgets,
  executions,
  actions,
}: {
  widget: MessageWidget;
  allWidgets: ReadonlyArray<MessageWidget>;
  executions: ReadonlyArray<ToolCallView>;
  actions: ReturnType<typeof createSlotActions>;
}) {
  const registration = resolveSlotRenderer(widget.type, widget.version);
  if (!registration || (registration.validate && !registration.validate(widget.data))) {
    return <SlotFallbackCard widget={widget} />;
  }
  const Renderer = registration.component;
  return (
    <SlotErrorBoundary widget={widget}>
      <Suspense fallback={<SlotFallbackCard widget={widget} />}>
        <Renderer
          widget={widget}
          allWidgets={allWidgets}
          executions={executions}
          actions={actions}
        />
      </Suspense>
    </SlotErrorBoundary>
  );
}

export function RichMessageResponse({
  executions = [],
  widgets: explicitWidgets,
  onFocusWorkbench,
  text,
  pending,
  complete,
  stopped,
  isAnimating,
}: {
  executions?: ReadonlyArray<ToolCallView>;
  widgets?: ReadonlyArray<MessageWidget>;
  onFocusWorkbench: (target: WorkbenchFocusTarget) => void;
  text: string;
  pending: string;
  complete: boolean;
  stopped: boolean;
  isAnimating: boolean;
}) {
  const widgets = useMemo(
    () => explicitWidgets ?? collectMessageWidgets(executions),
    [explicitWidgets, executions],
  );
  const widgetMap = useMemo(() => new Map(widgets.map((w) => [w.id, w])), [widgets]);
  const actions = useMemo(
    () => createSlotActions(executions, onFocusWorkbench),
    [executions, onFocusWorkbench],
  );

  const phase = stopped ? 'stopped' : complete ? 'complete' : 'streaming';
  const finalParts = useMemo(
    () =>
      widgets.length || text.includes('[[')
        ? parseAnswerSlots(text, widgets, phase)
        : text
          ? [{ kind: 'text' as const, content: text }]
          : [],
    [text, widgets, phase],
  );
  const pendingParts = useMemo(
    () =>
      pending
        ? widgets.length || pending.includes('[[')
          ? parseAnswerSlots(pending, widgets, 'pending')
          : [{ kind: 'text' as const, content: pending }]
        : [],
    [pending, widgets],
  );

  return (
    <>
      {pendingParts.map((part, i) =>
        part.kind === 'text' ? (
          <div
            key={'pending-' + i}
            className="assistant-text-block assistant-text-block--pending"
            aria-live="polite"
          >
            <MessageResponse isAnimating={isAnimating && i === pendingParts.length - 1}>
              {part.content}
            </MessageResponse>
          </div>
        ) : null,
      )}
      {finalParts.map((part, i) => {
        if (part.kind === 'text') {
          return (
            <div key={'text-' + i} className="assistant-text-block">
              <MessageResponse
                isAnimating={isAnimating && !pendingParts.length && i === finalParts.length - 1}
              >
                {part.content}
              </MessageResponse>
            </div>
          );
        }
        const widget = widgetMap.get(part.id);
        if (!widget) return null;
        return (
          <SlotOutlet
            key={`slot:${widget.id}`}
            widget={widget}
            allWidgets={widgets}
            executions={executions}
            actions={actions}
          />
        );
      })}
    </>
  );
}
