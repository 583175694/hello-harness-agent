import { describe, expect, it, vi } from 'vitest';

import { FakeSandboxProvider } from '../../../src/sandbox/fake-sandbox.provider';
import { SandboxJobService } from '../../../src/sandbox/sandbox-job.service';
import { SandboxManagerService } from '../../../src/sandbox/sandbox-manager.service';

describe('SandboxJobService', () => {
  it('starts a background job and lists it', async () => {
    const provider = new FakeSandboxProvider();
    const manager = new SandboxManagerService(provider, undefined);
    const jobs = new SandboxJobService(manager);
    const { jobId } = await jobs.startBackground({
      sessionId: 'session-a',
      runId: 'run-a',
      bash: { command: 'sleep:1', description: 'sleep test' },
      cwd: '/workspace',
      env: { HARNESS_SHELL: '1' },
    });
    expect(jobId).toBeTruthy();
    expect(manager.getRunningJobCount('session-a')).toBe(1);
    expect(jobs.hasPendingWatch('session-a')).toBe(true);
  });

  it('killJob updates meta visible to listJobs after stale upload snapshot', async () => {
    const provider = new FakeSandboxProvider();
    const manager = new SandboxManagerService(provider, undefined);
    const jobs = new SandboxJobService(manager);
    const { jobId } = await jobs.startBackground({
      sessionId: 'session-b',
      runId: 'run-b',
      bash: { command: 'sleep:999', description: 'long sleep' },
      cwd: '/workspace',
      env: { HARNESS_SHELL: '1' },
    });
    await jobs.killJob('session-b', jobId);
    const listed = await jobs.listJobs('session-b');
    const meta = listed.find((job) => job.jobId === jobId);
    expect(meta?.status).toBe('killed');
    expect(manager.getRunningJobCount('session-b')).toBe(0);
  });

  it('lists multiple jobs in a single container command', async () => {
    const provider = new FakeSandboxProvider();
    const manager = new SandboxManagerService(provider, undefined);
    const jobs = new SandboxJobService(manager);
    await jobs.startBackground({
      sessionId: 'session-c',
      runId: 'run-c',
      bash: { command: 'sleep:999', description: 'job 1' },
      cwd: '/workspace',
      env: { HARNESS_SHELL: '1' },
    });
    await jobs.startBackground({
      sessionId: 'session-c',
      runId: 'run-c',
      bash: { command: 'sleep:999', description: 'job 2' },
      cwd: '/workspace',
      env: { HARNESS_SHELL: '1' },
    });

    const session = [...provider.sessions.values()][0]!;
    const execSpy = vi.spyOn(session, 'execute');
    const listed = await jobs.listJobs('session-c');
    expect(listed).toHaveLength(2);
    expect(execSpy).toHaveBeenCalledTimes(1);
  });

  it('clears hasPendingWatch after all jobs are completed and reported', async () => {
    const provider = new FakeSandboxProvider();
    const manager = new SandboxManagerService(provider, undefined);
    const jobs = new SandboxJobService(manager);
    const { jobId } = await jobs.startBackground({
      sessionId: 'session-d',
      runId: 'run-d',
      bash: { command: 'sleep:999', description: 'long sleep' },
      cwd: '/workspace',
      env: { HARNESS_SHELL: '1' },
    });
    expect(jobs.hasPendingWatch('session-d')).toBe(true);

    await jobs.killJob('session-d', jobId);
    await jobs.syncJobs('session-d');
    expect(jobs.hasPendingWatch('session-d')).toBe(false);
  });
});
