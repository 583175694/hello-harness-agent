import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModuleRef } from '@nestjs/core';

import { FakeSandboxProvider } from '../../../src/sandbox/fake-sandbox.provider';
import type { SandboxInstanceRepository } from '../../../src/sandbox/sandbox-instance.repository';
import { SandboxJobWatcherService } from '../../../src/sandbox/sandbox-job-watcher.service';
import { SandboxJobService } from '../../../src/sandbox/sandbox-job.service';
import { SandboxManagerService } from '../../../src/sandbox/sandbox-manager.service';

describe('SandboxJobWatcherService', () => {
  beforeEach(() => {
    vi.stubEnv('SANDBOX_ENABLED', 'true');
    vi.stubEnv('SANDBOX_DOMAIN', '127.0.0.1:28473');
    vi.stubEnv('SANDBOX_API_KEY', 'test-key');
    vi.stubEnv('SANDBOX_IMAGE', 'harness-sandbox-browser@sha256:test');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function createWatcher(sessionIds: string[]) {
    const provider = new FakeSandboxProvider();
    const manager = new SandboxManagerService(provider, undefined);
    const jobs = new SandboxJobService(manager);
    const instances = {
      enabled: () => true,
      listActive: vi.fn(async () => sessionIds.map((sessionId) => ({ sessionId }))),
      findBySessionId: vi.fn(async () => undefined),
      upsertActive: vi.fn(async () => undefined),
      touchActivity: vi.fn(async () => undefined),
      markStale: vi.fn(async () => undefined),
      deleteBySessionId: vi.fn(async () => undefined),
    } as unknown as SandboxInstanceRepository;
    const moduleRef = { get: vi.fn(() => undefined) } as unknown as ModuleRef;
    const watcher = new SandboxJobWatcherService(
      jobs,
      manager,
      instances,
      undefined,
      moduleRef,
      undefined,
    );
    return { watcher, jobs, manager, instances };
  }

  it('prevents concurrent tick() overlap (non-reentrant)', async () => {
    const { watcher, jobs } = createWatcher(['s-reentrant']);
    let releaseSync!: () => void;
    const syncGate = new Promise<void>((resolve) => {
      releaseSync = resolve;
    });
    const syncSpy = vi.spyOn(jobs, 'syncJobs').mockImplementation(async () => {
      await syncGate;
      return [];
    });

    const first = watcher.tick();
    await new Promise((resolve) => setTimeout(resolve, 10));
    const second = watcher.tick();
    await second;

    expect(syncSpy).toHaveBeenCalledTimes(1);
    releaseSync();
    await first;
  });

  it('polls on-demand: skips subsequent ticks when no background jobs exist', async () => {
    const { watcher, jobs } = createWatcher(['s-idle']);
    const syncSpy = vi.spyOn(jobs, 'syncJobs');

    // First tick performs one-time bootstrap scan.
    await watcher.tick();
    expect(syncSpy).toHaveBeenCalledTimes(1);

    // Subsequent ticks do not touch the sandbox when there are no pending jobs.
    await watcher.tick();
    await watcher.tick();
    expect(syncSpy).toHaveBeenCalledTimes(1);

    // Starting a background job re-arms watching for that session.
    await jobs.startBackground({
      sessionId: 's-idle',
      runId: 'run-1',
      bash: { command: 'sleep:999', description: 'bg' },
      cwd: '/workspace',
      env: { HARNESS_SHELL: '1' },
    });
    await watcher.tick();
    expect(syncSpy).toHaveBeenCalledTimes(2);
  });

  it('skips busy session without queuing behind foreground commands', async () => {
    const { watcher, jobs, manager } = createWatcher(['s-busy']);
    const withSessionSpy = vi.spyOn(manager, 'withSession');

    let releaseForeground!: () => void;
    const foregroundGate = new Promise<void>((resolve) => {
      releaseForeground = resolve;
    });
    const foreground = manager.withSession('s-busy', async () => {
      await foregroundGate;
      return 'done';
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    const callsBeforeTick = withSessionSpy.mock.calls.length;

    await watcher.tick();
    expect(withSessionSpy.mock.calls.length).toBe(callsBeforeTick);

    releaseForeground();
    await foreground;

    // Session was not marked bootstrapped while skipped, so next idle tick scans it.
    const syncSpy = vi.spyOn(jobs, 'syncJobs');
    await watcher.tick();
    expect(syncSpy).toHaveBeenCalledTimes(1);
  });
});
