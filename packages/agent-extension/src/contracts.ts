import type { MessageWidget } from '@harness/agent-protocol';
import type { McpToolDescriptor, McpToolMiddleware } from './middleware.js';
import type { ExtensionToolBatchItem, ToolResultProjection } from './projection.js';

export interface ToolPolicy {
  readonly parallelSafe?: boolean;
  readonly cache?: 'default' | 'inflight-only' | 'none';
  readonly traceContent?: boolean;
}

export interface ExtensionRunContext {
  readonly tools: ReadonlyArray<McpToolDescriptor>;
  readonly initialUserMessage: string;
  readonly historicalWidgets?: ReadonlyArray<MessageWidget>;
}

export interface CompletionAdvice {
  readonly shouldEnterFinalAnswer?: boolean;
}

export interface ExtensionRun {
  /** Defer unphased streaming text during tool rounds to prevent partial slot token flicker. */
  readonly deferUnphasedTextDuringToolRounds?: boolean;
  getInitialHints?(): string[];
  getToolPolicy?(tool: McpToolDescriptor): ToolPolicy | undefined;
  projectResults?(
    batch: ReadonlyArray<ExtensionToolBatchItem>,
    ctx: { readonly latestUserMessage: string },
  ): ToolResultProjection[];
  getPostBatchHints?(): string[];
  getCompletionAdvice?(ctx: {
    readonly latestUserMessage: string;
    readonly hasActivePlan: boolean;
    readonly hasExplicitSkills: boolean;
  }): CompletionAdvice | undefined;
  getFinalAnswerInstruction?(): string | undefined;
  resolveReusableWidgets?(
    finalText: string,
    emittedWidgetIds: ReadonlySet<string>,
  ): MessageWidget[];
  dispose?(): void;
}

export interface AgentExtension {
  readonly id: string;
  readonly middlewares?: ReadonlyArray<McpToolMiddleware>;
  createRun(ctx: ExtensionRunContext): ExtensionRun | null;
}
