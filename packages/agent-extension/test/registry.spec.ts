import { describe, expect, it } from 'vitest';
import { createExtensionRegistry, type AgentExtension, type McpToolDescriptor } from '../src/index.js';

const sampleTool: McpToolDescriptor = {
  publicName: 'mcp__srv__ping',
  serverName: 'srv',
  serverHost: 'example.com',
  rawName: 'ping',
  parameters: { type: 'object', properties: {} },
};

describe('ExtensionRegistry', () => {
  it('returns null run and passes args/results through when empty', () => {
    const registry = createExtensionRegistry([]);
    expect(registry.createRun({ tools: [sampleTool], initialUserMessage: 'hi' })).toBeNull();
    const args = { a: 1 };
    expect(registry.applyBeforeToolCall(sampleTool, args)).toBe(args);
    const mapped = { status: 'succeeded' as const, output: 'ok' };
    expect(registry.applyAfterToolResult(sampleTool, {}, mapped)).toBe(mapped);
  });

  it('uses first matching middleware and strictest tool policy', () => {
    const extA: AgentExtension = {
      id: 'a',
      middlewares: [
        {
          id: 'm1',
          match: (t) => t.rawName === 'ping',
          beforeCall: (_t, args) => ({ ...args, from: 'm1' }),
        },
      ],
      createRun: () => ({
        getToolPolicy: () => ({ cache: 'default', traceContent: true }),
        getInitialHints: () => ['hint-1', 'shared'],
        projectResults: (batch) =>
          batch.map((b) => ({ toolCallId: b.toolCallId, model: { content: 'from-a' } })),
      }),
    };
    const extB: AgentExtension = {
      id: 'b',
      middlewares: [
        {
          id: 'm2',
          match: (t) => t.rawName === 'ping',
          beforeCall: (_t, args) => ({ ...args, from: 'm2' }),
        },
      ],
      createRun: () => ({
        getToolPolicy: () => ({ cache: 'inflight-only', traceContent: false }),
        getInitialHints: () => ['shared', 'hint-2'],
        projectResults: (batch) =>
          batch.map((b) => ({ toolCallId: b.toolCallId, model: { content: 'from-b' } })),
      }),
    };

    const registry = createExtensionRegistry([extA, extB]);
    expect(registry.applyBeforeToolCall(sampleTool, { x: 1 })).toEqual({ x: 1, from: 'm1' });

    const run = registry.createRun({ tools: [sampleTool], initialUserMessage: 'hi' });
    expect(run).not.toBeNull();
    expect(run!.getToolPolicy?.(sampleTool)).toEqual({
      cache: 'inflight-only',
      traceContent: false,
    });
    expect(run!.getInitialHints?.()).toEqual(['hint-1', 'shared', 'hint-2']);
    expect(
      run!.projectResults?.(
        [{ toolCallId: 'c1', toolName: sampleTool.publicName, input: {}, output: 'raw' }],
        { latestUserMessage: 'hi' },
      ),
    ).toEqual([{ toolCallId: 'c1', model: { content: 'from-a' } }]);
  });
});
