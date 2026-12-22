import type { ComponentType, LazyExoticComponent } from 'react';
import type { MessageWidget } from '@harness/agent-protocol';
import type { ToolCallView } from '../model/types';
import type { SlotActions } from './slot-actions';

export interface SlotRendererProps {
  widget: MessageWidget;
  allWidgets: ReadonlyArray<MessageWidget>;
  executions: ReadonlyArray<ToolCallView>;
  actions: SlotActions;
}

export interface SlotRegistration {
  readonly type: string;
  readonly version?: number;
  readonly validate?: (data: unknown) => boolean;
  readonly component: ComponentType<SlotRendererProps> | LazyExoticComponent<ComponentType<SlotRendererProps>>;
}

const registry = new Map<string, SlotRegistration>();

function keyFor(type: string, version?: number): string {
  return version !== undefined ? `${type}@${version}` : type;
}

export function registerSlotRenderer(registration: SlotRegistration): void {
  registry.set(keyFor(registration.type, registration.version), registration);
}

export function resolveSlotRenderer(
  type: string,
  version?: number,
): SlotRegistration | undefined {
  if (version !== undefined) {
    const exact = registry.get(keyFor(type, version));
    if (exact) return exact;
  }
  return registry.get(keyFor(type));
}
