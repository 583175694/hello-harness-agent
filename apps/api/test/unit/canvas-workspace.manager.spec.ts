import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CanvasWorkspaceManager,
  buildSystemMediaChannels,
  resolveSafeUserDir,
} from '../../src/canvas/canvas-workspace.manager';
import { ENV_KEYS } from '../../src/bootstrap/env.constants';

describe('CanvasWorkspaceManager', () => {
  let rootDir: string;
  let manager: CanvasWorkspaceManager;

  beforeEach(async () => {
    rootDir = await mkdtemp(path.join(os.tmpdir(), 'canvas-ws-test-'));
    const fakeConfig = {
      get: (key: string) => (key === ENV_KEYS.canvasDataDir ? rootDir : undefined),
    } as unknown as ConfigService;
    manager = new CanvasWorkspaceManager(fakeConfig);
  });

  afterEach(async () => {
    await manager.onModuleDestroy();
    await rm(rootDir, { recursive: true, force: true });
  });

  it('isolates storage directories and CanvasSession instances per userId', async () => {
    const alice = await manager.get('user-alice');
    const bob = await manager.get('user-bob');

    expect(alice.dir).not.toBe(bob.dir);
    expect(alice.dir.startsWith(rootDir + path.sep)).toBe(true);
    expect(bob.dir.startsWith(rootDir + path.sep)).toBe(true);
    expect(alice.storage).not.toBe(bob.storage);
    expect(alice.session).not.toBe(bob.session);
    expect((await stat(alice.dir)).isDirectory()).toBe(true);
    expect((await stat(bob.dir)).isDirectory()).toBe(true);

    const aliceAgain = await manager.get('user-alice');
    expect(aliceAgain).toBe(alice);
  });

  it('hashes unsafe userId strings to prevent path traversal outside rootDir', () => {
    const safe = resolveSafeUserDir(rootDir, '../../etc/passwd');
    expect(safe.startsWith(path.resolve(rootDir) + path.sep)).toBe(true);
    expect(safe).not.toContain('..');
    expect(() => resolveSafeUserDir(rootDir, '   ')).toThrow('CANVAS_INVALID_USER_ID');
  });

  it('provides MiniMax system channels solely from ConfigService env', () => {
    const emptyConfig = { get: () => undefined } as unknown as ConfigService;
    expect(buildSystemMediaChannels(emptyConfig)).toEqual([]);

    const configured = {
      get: (key: string) =>
        key === ENV_KEYS.minimaxApiKey
          ? 'test-minimax-key'
          : key === ENV_KEYS.minimaxBaseUrl
            ? 'https://api.minimaxi.com'
            : undefined,
    } as unknown as ConfigService;
    const channels = buildSystemMediaChannels(configured);
    expect(channels).toHaveLength(1);
    expect(channels[0]?.id).toBe('minimax');
    expect(
      channels[0]?.groups[0]?.models.map((m: { name: string }) => m.name),
    ).toContain('image-01');
    expect(
      channels[0]?.groups[0]?.models.map((m: { name: string }) => m.name),
    ).toContain('MiniMax-Hailuo-2.3');
  });
});
