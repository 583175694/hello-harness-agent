import { expect, it, vi } from 'vitest';
import {
  OpenSandboxSession,
  sandboxImageReference,
} from '../../../src/sandbox/opensandbox.provider';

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
