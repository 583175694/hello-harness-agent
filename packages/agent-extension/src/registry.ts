import type { MessageWidget } from '@harness/agent-protocol';
import type {
  AgentExtension,
  CompletionAdvice,
  ExtensionRun,
  ExtensionRunContext,
  ToolPolicy,
} from './contracts.js';
import type {
  McpToolDescriptor,
  McpToolExecutionResult,
  McpToolMiddleware,
  McpToolRawResult,
} from './middleware.js';
import type { ExtensionToolBatchItem, ToolResultProjection } from './projection.js';

export interface ExtensionRegistry {
  readonly extensions: ReadonlyArray<AgentExtension>;
  readonly middlewares: ReadonlyArray<McpToolMiddleware>;
  applyBeforeToolCall(
    tool: McpToolDescriptor,
    args: Record<string, unknown>,
  ): Record<string, unknown>;
  applyAfterToolResult(
    tool: McpToolDescriptor,
    rawResult: McpToolRawResult,
    mapped: McpToolExecutionResult,
  ): McpToolExecutionResult;
  createRun(ctx: ExtensionRunContext): ExtensionRun | null;
}

function mergePolicies(policies: ToolPolicy[]): ToolPolicy | undefined {
  if (!policies.length) return undefined;
  const cache = policies.some((p) => p.cache === 'inflight-only') ? 'inflight-only' : 'default';
  const traceContent = policies.some((p) => p.traceContent === false) ? false : undefined;
  return {
    cache,
    ...(traceContent !== undefined ? { traceContent } : {}),
  };
}

function dedupeStrings(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    if (!item || seen.has(item)) continue;
    seen.add(item);
    result.push(item);
  }
  return result;
}

export function createExtensionRegistry(
  extensions: ReadonlyArray<AgentExtension> = [],
): ExtensionRegistry {
  const middlewares = extensions.flatMap((ext) => ext.middlewares ?? []);

  return {
    extensions,
    middlewares,

    applyBeforeToolCall(tool, args) {
      const handler = middlewares.find((m) => m.match(tool) && m.beforeCall);
      return handler?.beforeCall ? handler.beforeCall(tool, args) : args;
    },

    applyAfterToolResult(tool, rawResult, mapped) {
      const handler = middlewares.find((m) => m.match(tool) && m.afterCall);
      return handler?.afterCall ? handler.afterCall(tool, rawResult, mapped) : mapped;
    },

    createRun(ctx) {
      const runs = extensions
        .map((ext) => ext.createRun(ctx))
        .filter((run): run is ExtensionRun => run !== null);
      if (!runs.length) return null;

      return {
        deferUnphasedTextDuringToolRounds: runs.some(
          (r) => r.deferUnphasedTextDuringToolRounds === true,
        ),

        getInitialHints() {
          return dedupeStrings(runs.flatMap((r) => r.getInitialHints?.() ?? []));
        },

        getToolPolicy(tool) {
          const policies = runs
            .map((r) => r.getToolPolicy?.(tool))
            .filter((p): p is ToolPolicy => Boolean(p));
          return mergePolicies(policies);
        },

        projectResults(batch: ReadonlyArray<ExtensionToolBatchItem>, runCtx) {
          // Single primary processor per toolCallId; first projection wins on model/preview.
          const claimed = new Set<string>();
          const result: ToolResultProjection[] = [];
          for (const run of runs) {
            if (!run.projectResults) continue;
            const unclaimed = batch.filter((item) => !claimed.has(item.toolCallId));
            if (!unclaimed.length) break;
            for (const proj of run.projectResults(unclaimed, runCtx)) {
              if (claimed.has(proj.toolCallId)) continue;
              claimed.add(proj.toolCallId);
              result.push(proj);
            }
          }
          return result;
        },

        getPostBatchHints() {
          return dedupeStrings(runs.flatMap((r) => r.getPostBatchHints?.() ?? []));
        },

        getCompletionAdvice(adviceCtx): CompletionAdvice | undefined {
          const shouldFinish = runs.some(
            (r) => r.getCompletionAdvice?.(adviceCtx)?.shouldEnterFinalAnswer === true,
          );
          return shouldFinish ? { shouldEnterFinalAnswer: true } : undefined;
        },

        getFinalAnswerInstruction() {
          for (const run of runs) {
            const instruction = run.getFinalAnswerInstruction?.();
            if (instruction) return instruction;
          }
          return undefined;
        },

        resolveReusableWidgets(finalText, emittedWidgetIds) {
          const seen = new Set<string>(emittedWidgetIds);
          const reused: MessageWidget[] = [];
          for (const run of runs) {
            for (const widget of run.resolveReusableWidgets?.(finalText, seen) ?? []) {
              if (seen.has(widget.id)) continue;
              seen.add(widget.id);
              reused.push(widget);
            }
          }
          return reused;
        },

        dispose() {
          for (const run of runs) run.dispose?.();
        },
      };
    },
  };
}
