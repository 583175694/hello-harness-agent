import { Component, type ReactNode } from 'react';
import type { MessageWidget } from '@harness/agent-protocol';

export function SlotFallbackCard({ widget }: { widget: MessageWidget }) {
  return (
    <div className="rounded-lg border border-border-subtle bg-surface-subtle px-3 py-2 text-xs text-text-secondary">
      {widget.fallback?.text ?? `【${widget.title}】`}
    </div>
  );
}

interface Props {
  widget: MessageWidget;
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class SlotErrorBoundary extends Component<Props, State> {
  override state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  override componentDidCatch(): void {
    // Isolate widget rendering failures so the surrounding Markdown remains intact.
  }

  override render(): ReactNode {
    if (this.state.hasError) {
      return <SlotFallbackCard widget={this.props.widget} />;
    }
    return this.props.children;
  }
}
