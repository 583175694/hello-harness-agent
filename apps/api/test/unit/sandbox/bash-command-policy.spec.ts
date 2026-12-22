import { describe, expect, it } from 'vitest';

import { BashCommandPolicyService } from '../../../src/sandbox/bash-command-policy.service';

describe('BashCommandPolicyService', () => {
  const policy = new BashCommandPolicyService();

  it('classifies workspace commands as auto', () => {
    expect(policy.classify({ command: 'echo ok' })).toBeNull();
    expect(policy.classify({ command: 'echo hello > out.txt' })).toBeNull();
    expect(policy.classify({ command: 'npm test' })).toBeNull();
    expect(policy.classify({ command: 'python script.py' })).toBeNull();
  });

  it('blocks ssh/scp/rsync/nc and loopback/private/metadata targets', () => {
    expect(policy.classify({ command: 'ssh root@1.2.3.4' })).toBe('blocked');
    expect(policy.classify({ command: 'scp a.txt user@host:/tmp/' })).toBe('blocked');
    expect(policy.classify({ command: 'rsync -av . host:/tmp/' })).toBe('blocked');
    expect(policy.classify({ command: 'nc -zv 10.0.0.1 80' })).toBe('blocked');
    expect(policy.classify({ command: 'curl http://169.254.169.254/latest/meta-data/' })).toBe(
      'blocked',
    );
    expect(policy.classify({ command: 'curl http://127.0.0.1:4318/healthz' })).toBe('blocked');
    expect(policy.classify({ command: 'curl http://192.168.1.1/api' })).toBe('blocked');
    expect(policy.classify({ command: 'agent-browser open http://localhost:4317' })).toBe('blocked');
    expect(policy.blockReason({ command: 'ssh root@1.2.3.4' })).toBeTruthy();
  });

  it('classifies network and install commands', () => {
    expect(policy.classify({ command: 'curl https://example.com' })).toBe('network');
    expect(policy.classify({ command: 'pip install requests' })).toBe('install');
    expect(policy.classify({ command: 'npm install lodash' })).toBe('install');
  });

  it('classifies agent-browser with URLs as network', () => {
    expect(
      policy.classify({ command: 'agent-browser open https://example.com' }),
    ).toBe('network');
    expect(policy.classify({ command: 'agent-browser snapshot' })).toBeNull();
    expect(
      policy.classify({ command: 'agent-browser screenshot /workspace/out.png' }),
    ).toBeNull();
  });
});
