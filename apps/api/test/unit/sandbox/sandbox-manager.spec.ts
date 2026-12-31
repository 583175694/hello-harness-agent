import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeSandboxProvider } from '../../../src/sandbox/fake-sandbox.provider';
import { sandboxUnavailable } from '../../../src/sandbox/sandbox-error';
import { SandboxInstanceRepository } from '../../../src/sandbox/sandbox-instance.repository';
import { SandboxManagerService } from '../../../src/sandbox/sandbox-manager.service';
import { resolveWorkspacePath } from '../../../src/sandbox/sandbox-path';
import { boundStreamTail } from '../../../src/sandbox/sandbox-output';
import type {
  SandboxCommandInput,
  SandboxCommandResult,
  SandboxProvider,
  SandboxSession,
} from '../../../src/sandbox/sandbox.types';

describe('sandbox manager', () => {
  beforeEach(() => {
    vi.stubEnv('SANDBOX_ENABLED', 'true');
    vi.stubEnv('SANDBOX_DOMAIN', '127.0.0.1:28473');
    vi.stubEnv('SANDBOX_API_KEY', 'test-key');
    vi.stubEnv('SANDBOX_IMAGE', 'harness-sandbox-browser@sha256:test');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });
  it('resolves workspace-relative paths and rejects escapes', () => {
    expect(resolveWorkspacePath('.')).toBe('/workspace');
    expect(resolveWorkspacePath('out/a.txt')).toBe('/workspace/out/a.txt');
    expect(() => resolveWorkspacePath('../etc')).toThrow();
    expect(() => resolveWorkspacePath('/tmp')).toThrow();
  });

  it('prefers tail when truncating model-visible output', () => {
    const text = `${'H'.repeat(20_000)}${'T'.repeat(20_000)}`;
    const bounded = boundStreamTail(text);
    expect(bounded.truncated).toBe(true);
    expect(bounded.text.startsWith('[output truncated]')).toBe(true);
    expect(bounded.text.endsWith('T')).toBe(true);
  });

  it('reuses one sandbox session across runs and keeps it alive between run leases', async () => {
    const provider = new FakeSandboxProvider();
    const manager = new SandboxManagerService(provider, undefined);
    const sessionId = 'session-reuse';
    manager.acquireRunLease(sessionId, 'run-1');
    await manager.execute(sessionId, {
      command: 'echo one',
      cwd: '/workspace',
      timeoutMs: 5_000,
    });
    manager.acquireRunLease(sessionId, 'run-2');
    await manager.execute(sessionId, {
      command: 'echo two',
      cwd: '/workspace',
      timeoutMs: 5_000,
    });
    expect(provider.sessions.size).toBe(1);
    await manager.releaseRunLease('run-1');
    expect(provider.sessions.size).toBe(1);
    expect([...provider.sessions.values()][0]?.destroyed).toBe(false);
    await manager.releaseRunLease('run-2');
    expect(provider.sessions.size).toBe(1);
    expect([...provider.sessions.values()][0]?.destroyed).toBe(false);

    manager.acquireRunLease(sessionId, 'run-3');
    const result = await manager.execute(sessionId, {
      command: 'echo again',
      cwd: '/workspace',
      timeoutMs: 5_000,
    });
    expect(result.exitCode).toBe(0);
    expect(provider.sessions.size).toBe(1);
    expect([...provider.sessions.values()][0]?.destroyed).toBe(false);
  });

  it('reports nonzero exits as command results', async () => {
    const manager = new SandboxManagerService(new FakeSandboxProvider(), undefined);
    const result = await manager.execute('session-2', {
      command: 'fail',
      cwd: '/workspace',
      timeoutMs: 5_000,
    });
    expect(result.exitCode).toBe(1);
    expect(result.timedOut).toBe(false);
  });

  it('auto-recreates sandbox once on not-found error and preserves active run lease', async () => {
    let createdCount = 0;
    const makeSession = (
      id: string,
      impl: (input: SandboxCommandInput) => Promise<SandboxCommandResult>,
    ): SandboxSession => ({
      id,
      execute: impl,
      upload: async () => undefined,
      stat: async ({ path }) => ({ path, kind: 'missing', size: null }),
      download: async () => new Uint8Array(),
      destroy: async () => undefined,
    });

    const provider: SandboxProvider = {
      create: vi.fn(async () => {
        createdCount += 1;
        if (createdCount === 1) {
          return makeSession('sb-dead', async () => {
            throw sandboxUnavailable('Sandbox sb-dead not found.', true, true);
          });
        }
        return makeSession('sb-fresh', async () => ({
          exitCode: 0,
          signal: null,
          timedOut: false,
          aborted: false,
          timeoutMs: 5_000,
          stdout: 'recovered',
          stderr: '',
          durationMs: 1,
        }));
      }),
    };

    const instances = {
      findBySessionId: vi.fn(async () => undefined),
      upsertActive: vi.fn(async () => undefined),
      touchActivity: vi.fn(async () => undefined),
      markStale: vi.fn(async () => undefined),
      deleteBySessionId: vi.fn(async () => undefined),
    } as unknown as SandboxInstanceRepository;

    const manager = new SandboxManagerService(provider, instances);
    manager.acquireRunLease('s-1', 'run-1');

    const result = await manager.execute('s-1', {
      command: 'echo ok',
      cwd: '/workspace',
      timeoutMs: 5_000,
    });
    expect(result.stdout).toBe('recovered');
    expect(createdCount).toBe(2);
    expect(instances.deleteBySessionId).toHaveBeenCalledWith('s-1','sb-dead');
    expect(instances.upsertActive).toHaveBeenCalledTimes(2);

    // Raw error message from withSession (e.g. upload / stat) also triggers single recreate
    let withSessionAttempts = 0;
    const rawResult = await manager.withSession('s-1', async (session) => {
      withSessionAttempts += 1;
      if (withSessionAttempts === 1) {
        throw new Error(`Sandbox ${session.id} not found.`);
      }
      return session.id;
    });
    expect(rawResult).toBe('sb-fresh');
    expect(createdCount).toBe(3);

    // Active run lease was preserved across recreation; releasing it should not throw
    await manager.releaseRunLease('run-1');
  });

  it('retries at most once on persistent not-found and does not recreate on non-404 errors', async () => {
    const makeSession = (
      id: string,
      impl: (input: SandboxCommandInput) => Promise<SandboxCommandResult>,
    ): SandboxSession => ({
      id,
      execute: impl,
      upload: async () => undefined,
      stat: async ({ path }) => ({ path, kind: 'missing', size: null }),
      download: async () => new Uint8Array(),
      destroy: async () => undefined,
    });

    let createdCount = 0;
    const provider: SandboxProvider = {
      create: vi.fn(async () => {
        createdCount += 1;
        return makeSession(`sb-${createdCount}`, async () => {
          throw sandboxUnavailable(`Sandbox sb-${createdCount} not found.`, true, true);
        });
      }),
    };

    const manager = new SandboxManagerService(provider, undefined);
    await expect(
      manager.execute('s-loop', { command: 'echo hi', cwd: '/workspace', timeoutMs: 5_000 }),
    ).rejects.toThrow(/not found/);
    expect(createdCount).toBe(2);

    let fileErrCreates = 0;
    const fileErrProvider: SandboxProvider = {
      create: vi.fn(async () => {
        fileErrCreates += 1;
        return makeSession('sb-live', async () => {
          throw sandboxUnavailable('File /workspace/a.txt not found', true, false);
        });
      }),
    };
    const manager2 = new SandboxManagerService(fileErrProvider, undefined);
    await expect(
      manager2.execute('s-file', { command: 'cat a.txt', cwd: '/workspace', timeoutMs: 5_000 }),
    ).rejects.toThrow(/File \/workspace\/a\.txt not found/);
    expect(fileErrCreates).toBe(1);
  });

  it('enforces SANDBOX_MAX_ACTIVE after attempting idle cleanup', async () => {
    vi.stubEnv('SANDBOX_MAX_ACTIVE', '1');
    const manager = new SandboxManagerService(new FakeSandboxProvider(), undefined);
    manager.acquireRunLease('s-active-1', 'run-1');
    await manager.execute('s-active-1', {
      command: 'echo first',
      cwd: '/workspace',
      timeoutMs: 5_000,
    });

    await expect(
      manager.execute('s-active-2', {
        command: 'echo second',
        cwd: '/workspace',
        timeoutMs: 5_000,
      }),
    ).rejects.toThrow(/当前沙箱资源繁忙/);
  });

  it('tryWithSession skips when session is busy and succeeds once idle', async () => {
    const manager = new SandboxManagerService(new FakeSandboxProvider(), undefined);
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = manager.withSession('s-busy', async () => {
      await firstGate;
      return 'first-done';
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(manager.isBusy('s-busy')).toBe(true);

    const skipped = await manager.tryWithSession('s-busy', async () => 'should-not-run');
    expect(skipped).toEqual({ skipped: true });

    releaseFirst();
    await expect(first).resolves.toBe('first-done');
    expect(manager.isBusy('s-busy')).toBe(false);

    const after = await manager.tryWithSession('s-busy', async () => 'ok');
    expect(after).toEqual({ skipped: false, value: 'ok' });
  });

  it('withSession aborts immediately while queued without poisoning subsequent tasks', async () => {
    const manager = new SandboxManagerService(new FakeSandboxProvider(), undefined);
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const first = manager.withSession('s-abort', async () => {
      await firstGate;
      return 'first';
    });

    const controller = new AbortController();
    const abortedWork = vi.fn(async () => 'aborted-work');
    const queued = manager.withSession('s-abort', abortedWork, { signal: controller.signal });
    const third = manager.withSession('s-abort', async () => 'third');

    controller.abort();
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' });
    expect(abortedWork).not.toHaveBeenCalled();

    releaseFirst();
    await expect(first).resolves.toBe('first');
    await expect(third).resolves.toBe('third');
    expect(abortedWork).not.toHaveBeenCalled();
    expect(manager.isBusy('s-abort')).toBe(false);
  });
});
