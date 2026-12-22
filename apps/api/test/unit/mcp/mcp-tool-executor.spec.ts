import { describe, expect, it, vi } from 'vitest';
import { createExtensionRegistry } from '@harness/agent-extension';
import { createMarketExtension } from '@harness/market';
import { AGENT_ERROR_CODES } from '@harness/agent-protocol';

import { McpToolExecutor } from '../../../src/mcp/mcp-tool-executor';
import type { McpConnectionManager } from '../../../src/mcp/mcp-connection.manager';
import type { McpToolCatalogService } from '../../../src/mcp/mcp-tool-catalog.service';
import type { McpToolCatalogEntry, RunMcpSnapshot } from '../../../src/mcp/mcp.types';

const snapshot: RunMcpSnapshot = {
  catalogGeneration: 3,
  serverInstructions: [],
  latchedServerNames: ['demo'],
  serverIcons: [],
  serverToolPolicy: [{ serverName: 'demo', enabledTools: null }],
  entries: [
    {
      publicName: 'mcp__demo__ping',
      serverName: 'demo',
      rawName: 'ping',
      description: 'ping',
      parameters: { type: 'object', properties: {} },
      defaultApproval: 'require_approval',
      boundGeneration: 3,
      toolCallTimeoutMs: 5_000,
    },
  ],
};

function mockCatalog(entry?: McpToolCatalogEntry): McpToolCatalogService {
  return {
    lookupEntry: vi.fn((_name: string, snap?: RunMcpSnapshot) => {
      if (!entry) return undefined;
      if (snap && entry.boundGeneration !== snap.catalogGeneration) return entry;
      return entry;
    }),
  } as unknown as McpToolCatalogService;
}

function mockConnections(input: {
  generation?: number;
  client?: { callTool: ReturnType<typeof vi.fn> };
  runtime?: { status: string };
  invalidateServer?: ReturnType<typeof vi.fn>;
}): McpConnectionManager {
  return {
    getCatalogGeneration: vi.fn(() => input.generation ?? 3),
    getClient: vi.fn(() => input.client),
    getServerRuntime: vi.fn(() => input.runtime ?? { status: 'connected' }),
    invalidateServer: input.invalidateServer ?? vi.fn(async () => undefined),
  } as unknown as McpConnectionManager;
}

describe('McpToolExecutor', () => {
  it('returns mcpCatalogStale when snapshot generation diverges from live', async () => {
    const entry = snapshot.entries[0]!;
    const executor = new McpToolExecutor(
      mockConnections({ generation: 4 }),
      mockCatalog(entry),
    );
    const result = await executor.execute('mcp__demo__ping', {}, { userId: 'local-user', runId: 'r1', sessionId: 's1', messageId: 'm1', toolCallId: 'c1' }, snapshot);
    expect(result.status).toBe('failed');
    if (result.status === 'failed') {
      expect(result.error.code).toBe(AGENT_ERROR_CODES.mcpCatalogStale);
    }
  });

  it('returns mcpUnavailable when server is not connected', async () => {
    const entry = snapshot.entries[0]!;
    const executor = new McpToolExecutor(
      mockConnections({ generation: 3, runtime: { status: 'degraded' }, client: undefined }),
      mockCatalog(entry),
    );
    const result = await executor.execute('mcp__demo__ping', {}, { userId: 'local-user', runId: 'r1', sessionId: 's1', messageId: 'm1', toolCallId: 'c1' }, snapshot);
    expect(result.status).toBe('failed');
    if (result.status === 'failed') {
      expect(result.error.code).toBe(AGENT_ERROR_CODES.mcpUnavailable);
    }
  });

  it('calls MCP client with raw tool name on success', async () => {
    const entry = snapshot.entries[0]!;
    const callTool = vi.fn(async () => ({ content: [{ type: 'text', text: 'pong' }] }));
    const executor = new McpToolExecutor(
      mockConnections({ generation: 3, client: { callTool }, runtime: { status: 'connected' } }),
      mockCatalog(entry),
    );
    const result = await executor.execute('mcp__demo__ping', {}, { userId: 'local-user', runId: 'r1', sessionId: 's1', messageId: 'm1', toolCallId: 'c1' }, snapshot);
    expect(callTool).toHaveBeenCalledWith(
      { name: 'ping', arguments: {} },
      undefined,
      expect.objectContaining({ timeout: 5_000 }),
    );
    expect(result.status).toBe('succeeded');
  });

  it('invalidates server cache when callTool fails with a transport error', async () => {
    const entry = snapshot.entries[0]!;
    const callTool = vi.fn(async () => {
      throw new Error('read ECONNRESET');
    });
    const invalidateServer = vi.fn(async () => undefined);
    const executor = new McpToolExecutor(
      mockConnections({
        generation: 3,
        client: { callTool },
        runtime: { status: 'connected' },
        invalidateServer,
      }),
      mockCatalog(entry),
    );
    const result = await executor.execute(
      'mcp__demo__ping',
      {},
      { userId: 'local-user', runId: 'r1', sessionId: 's1', messageId: 'm1', toolCallId: 'c1' },
      snapshot,
    );
    expect(result.status).toBe('failed');
    expect(invalidateServer).toHaveBeenCalledWith('local-user', 'demo');
  });
});

it.each([true, false])('uses structured-only daily results only for Tushare (enabled %s)', async (tushare) => {
  const entry = {
    ...snapshot.entries[0]!,
    rawName: 'daily',
    publicName: 'mcp__demo__daily',
    serverHost: tushare ? 'api.tushare.pro' : 'example.com',
  };
  const structuredContent = { code: 0, data: { fields: ['close'], items: [[100]] } };
  const callTool = vi.fn(async () => ({ content: [], structuredContent }));
  const executor = new McpToolExecutor(
    mockConnections({ client: { callTool } }),
    mockCatalog(entry),
    createExtensionRegistry([createMarketExtension()]),
  );
  const result = await executor.execute(entry.publicName, {}, {
    userId: 'local-user', runId: 'r1', sessionId: 's1', messageId: 'm1', toolCallId: 'c1',
  }, { ...snapshot, entries: [entry] });
  expect(result).toEqual({ status: 'succeeded', output: tushare ? JSON.stringify(structuredContent) : '(empty)' });
});

it.each(['daily', 'index_member_all'])('maps the code field separately from the input symbol for %s', async (rawName) => {
  const entry = {
    ...snapshot.entries[0]!,
    rawName,
    serverHost: 'api.tushare.pro',
    parameters: { properties: { symbol: {} } },
  };
  const callTool = vi.fn(async () => ({ content: [] }));
  const executor = new McpToolExecutor(
    mockConnections({ client: { callTool } }),
    mockCatalog(entry),
    createExtensionRegistry([createMarketExtension()]),
  );
  const args = { ts_code: '600519.SH', fields: ['symbol', 'ts_code', 'trade_date'] };
  await executor.execute(entry.publicName, args, { userId: 'local-user', runId: 'r1', sessionId: 's1', messageId: 'm1', toolCallId: 'c1' }, snapshot);
  expect(callTool.mock.calls[0]).toMatchObject([{ name: rawName, arguments: { symbol: '600519.SH', fields: ['ts_code', 'trade_date'] } }, undefined, expect.anything()]);
  expect(args.fields).toHaveLength(3);
});
