import { describe, expect, it } from 'vitest';
import {
  flattenOpenInferenceMessages,
  redactSecrets,
  truncateForTrace,
} from '../../src/tracing/tracing.sanitize';

describe('tracing.sanitize', () => {
  it('redacts bearer tokens, sk- keys, and sensitive JSON/KV fields', () => {
    const raw = JSON.stringify({
      authorization: 'Bearer abcdefghijklmnop',
      apiKey: 'sk-1234567890abcdef',
      secret: 'my-super-secret',
      note: 'cookie=session_xyz12345; normal=ok',
    });

    const redacted = redactSecrets(raw);
    expect(redacted).not.toContain('abcdefghijklmnop');
    expect(redacted).not.toContain('sk-1234567890abcdef');
    expect(redacted).not.toContain('my-super-secret');
    expect(redacted).not.toContain('session_xyz12345');
    expect(redacted).toContain('[REDACTED]');
    expect(redacted).toContain('normal=ok');
  });

  it('truncates long values and appends total length marker', () => {
    const input = 'x'.repeat(200);
    const truncated = truncateForTrace(input, 80);
    expect(truncated.startsWith('x'.repeat(80))).toBe(true);
    expect(truncated).toContain('...[truncated total=200]');
  });

  it('flattens OpenInference messages with role, content, reasoning, and toolCalls', () => {
    const attrs = flattenOpenInferenceMessages(
      'llm.input_messages',
      [
        { role: 'system', content: 'You are helpful.' },
        {
          role: 'assistant',
          content: 'Calling bash',
          reasoning: 'Need to check files',
          toolCalls: [{ id: 'call_1', name: 'bash', arguments: '{"command":"ls"}' }],
        },
        { role: 'tool', toolCallId: 'call_1', content: 'ok' },
      ],
      1024,
    );

    expect(attrs['llm.input_messages.0.message.role']).toBe('system');
    expect(attrs['llm.input_messages.0.message.content']).toBe('You are helpful.');
    expect(attrs['llm.input_messages.1.message.reasoning']).toBe('Need to check files');
    expect(attrs['llm.input_messages.1.message.tool_calls.0.tool_call.id']).toBe('call_1');
    expect(attrs['llm.input_messages.1.message.tool_calls.0.tool_call.function.name']).toBe('bash');
    expect(attrs['llm.input_messages.2.message.tool_call_id']).toBe('call_1');
  });
});
