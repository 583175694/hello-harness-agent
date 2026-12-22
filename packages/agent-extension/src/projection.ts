import type { MessageWidget } from '@harness/agent-protocol';

export interface ExtensionToolBatchItem {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly input: unknown;
  readonly output: unknown;
}

export interface ToolResultProjection {
  readonly toolCallId: string;
  readonly model?: {
    readonly content: string;
    readonly smallerViews?: (content: string) => Iterable<string>;
  };
  readonly preview?: {
    readonly content: string;
  };
  readonly widgets?: MessageWidget[];
}
