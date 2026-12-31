import { describe, expect, it, vi } from 'vitest';
import type { Logger } from 'nestjs-pino';
import { toolNames } from '@infinite-canvas/server';
import {
  CanvasToolValidationError,
  CanvasToolsService,
  type RunCanvasContext,
} from '../../src/canvas/canvas-tools.service';
import type { CanvasWorkspaceManager } from '../../src/canvas/canvas-workspace.manager';
import type { FilesService } from '../../src/files/files.service';

const PLUGIN_DESCRIPTOR = {
  name: 'plugin_read_demo_echo',
  description: 'Demo plugin echo tool',
  binding: '11111111-1111-4111-8111-111111111111',
  readOnly: true,
  inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
  outputSchema: { type: 'object' },
};

function makeService(callToolImpl = vi.fn(), importGeneratedBytes = vi.fn()) {
  const session = {
    callTool: callToolImpl,
    listPluginTools: vi.fn().mockResolvedValue([PLUGIN_DESCRIPTOR]),
  };
  const manager = {
    get: vi.fn().mockResolvedValue({ session }),
    getIfOpen: vi.fn().mockResolvedValue({ session }),
  } as unknown as CanvasWorkspaceManager;
  const logger = {
    warn: vi.fn(),
    log: vi.fn(),
    error: vi.fn(),
  } as unknown as Logger;
  const files = {
    importGeneratedBytes,
  } as unknown as FilesService;
  const service = new CanvasToolsService(manager, logger, files);
  return { service, session, manager, files };
}

describe('CanvasToolsService', () => {
  it('exposes no tools when canvasContext is absent', () => {
    const { service } = makeService();
    expect(service.definitions(undefined)).toEqual([]);
    expect(service.isCanvasTool('canvas_get_state', undefined)).toBe(false);
  });

  it('exposes all 13 built-in canvas tools plus latched plugin tools when canvasContext is present', () => {
    const { service } = makeService();
    const ctx: RunCanvasContext = {
      clientId: 'client-1',
      projectId: 'proj-1',
      pluginTools: [PLUGIN_DESCRIPTOR],
    };
    const defs = service.definitions(ctx);
    const names = defs.map((d) => d.name);
    expect(names).toEqual([...toolNames, PLUGIN_DESCRIPTOR.name]);
    expect(service.isCanvasTool('canvas_get_state', ctx)).toBe(true);
    expect(service.isCanvasTool(PLUGIN_DESCRIPTOR.name, ctx)).toBe(true);
  });

  it('validates built-in and plugin tool arguments', () => {
    const { service } = makeService();
    const ctx: RunCanvasContext = {
      clientId: 'client-1',
      projectId: 'proj-1',
      pluginTools: [PLUGIN_DESCRIPTOR],
    };
    expect(service.parseInput('canvas_get_state', '{}', ctx)).toEqual({});
    expect(
      service.parseInput(
        PLUGIN_DESCRIPTOR.name,
        JSON.stringify({ binding: PLUGIN_DESCRIPTOR.binding, input: { text: 'hi' } }),
        ctx,
      ),
    ).toEqual({ binding: PLUGIN_DESCRIPTOR.binding, input: { text: 'hi' } });
    expect(() => service.parseInput('canvas_get_state', '{bad json', ctx)).toThrow(
      CanvasToolValidationError,
    );
  });

  it('dispatches tool execution through user workspace CanvasSession', async () => {
    const callTool = vi.fn().mockResolvedValue({ projectId: 'proj-1', nodes: [] });
    const { service } = makeService(callTool);
    const ctx: RunCanvasContext = { clientId: 'client-1', projectId: 'proj-1' };
    const result = await service.execute(
      'canvas_get_state',
      {},
      { userId: 'user-1', sessionId: 's-1', messageId: 'm-1', toolCallId: 'tc-1' },
      ctx,
    );
    expect(result).toEqual({ status: 'succeeded', output: { projectId: 'proj-1', nodes: [] } });
    expect(callTool).toHaveBeenCalledWith('canvas_get_state', {}, 'client-1', 'proj-1', undefined);
  });

  it('persists canvas_view_image base64 output via FilesService and strips raw bytes', async () => {
    const base64 = Buffer.from('fake-png-bytes').toString('base64');
    const callTool = vi.fn().mockResolvedValue({
      storageKey: 'img-1',
      image: { mimeType: 'image/png', data: base64 },
    });
    const importGeneratedBytes = vi.fn().mockResolvedValue({ fileId: 'file-123' });
    const { service } = makeService(callTool, importGeneratedBytes);
    const result = await service.execute(
      'canvas_view_image',
      { storageKey: 'img-1' },
      { userId: 'user-1', sessionId: 's-1', messageId: 'm-1', toolCallId: 'tc-12345678' },
      { clientId: 'client-1', projectId: 'proj-1' },
    );
    expect(importGeneratedBytes).toHaveBeenCalledOnce();
    expect(result).toEqual({
      status: 'succeeded',
      output: { storageKey: 'img-1', viewImageFileId: 'file-123' },
    });
  });
});
