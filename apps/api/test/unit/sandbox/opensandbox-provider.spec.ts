import { expect, it, vi } from 'vitest';
import { Sandbox } from '@alibaba-group/opensandbox';
import {
  OpenSandboxProvider,
  OpenSandboxSession,
  sandboxImageReference,
} from '../../../src/sandbox/opensandbox.provider';
import { readSandboxRuntimeConfig } from '../../../src/sandbox/sandbox-config';

it('uses only pinned local browser image IDs on loopback', () => {
  const id = 'sha256:' + '1'.repeat(64);
  const ref = 'harness-sandbox-browser:local@' + id;
  expect(sandboxImageReference('127.0.0.1:28473', ref)).toBe(id);
  expect(sandboxImageReference('sandbox.internal', ref)).toBe(ref);
  expect(sandboxImageReference('localhost', 'registry/' + ref)).toBe('registry/' + ref);
});
it('preserves multiline shell arguments and separate output lines', async () => {
  const run = vi
    .fn()
    .mockResolvedValue({
      exitCode: 0,
      logs: { stdout: [{ text: 'a' }, { text: 'b' }], stderr: [] },
    });
  const session = new OpenSandboxSession('test', { commands: { run } } as never);
  const result = await session.execute({
    command: "cat <<'EOF'\n$HOME\nEOF",
    cwd: '/workspace',
    timeoutMs: 1000,
  });
  expect(run.mock.calls[0]![0]).toContain('\n$HOME\nEOF');
  expect(result.stdout).toBe('a\nb');
});

it('passes CPU and memory resource limits when creating a sandbox', async () => {
  const createSpy = vi.spyOn(Sandbox, 'create').mockResolvedValue({
    id: 'sb-res-1',
    files: { createDirectories: vi.fn().mockResolvedValue(undefined) },
  } as never);
  try {
    const provider = new OpenSandboxProvider(
      readSandboxRuntimeConfig({
        SANDBOX_ENABLED: 'true',
        SANDBOX_DOMAIN: '127.0.0.1:28473',
        SANDBOX_API_KEY: 'test-key',
        SANDBOX_IMAGE: 'harness-sandbox-browser@sha256:test',
      }),
    );
    await provider.create({
      image: 'harness-sandbox-browser@sha256:test',
      ttlMs: 60_000,
      metadata: { sessionId: 's-1' },
    });
    expect(createSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        resource: { cpu: '1', memory: '2048Mi' },
      }),
    );
  } finally {
    createSpy.mockRestore();
  }
});
