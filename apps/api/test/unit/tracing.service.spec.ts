import { SpanStatusCode } from '@opentelemetry/api';
import { InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-node';
import { afterEach, describe, expect, it } from 'vitest';
import { TracingService } from '../../src/tracing/tracing.service';

describe('TracingService', () => {
  const services: TracingService[] = [];

  afterEach(async () => {
    while (services.length > 0) {
      const svc = services.pop();
      await svc?.onModuleDestroy();
    }
  });

  it('acts as a pure no-op when disabled', async () => {
    const tracing = TracingService.createForTest({ enabled: false });
    services.push(tracing);

    expect(tracing.isEnabled()).toBe(false);
    expect(tracing.shouldCaptureContent()).toBe(false);
    expect(tracing.startSpan('ignored')).toBeUndefined();

    const value = await tracing.withSpan('agent.run', { 'session.id': 's1' }, async (span) => {
      expect(span).toBeUndefined();
      return 42;
    });
    expect(value).toBe(42);

    await expect(
      tracing.withSpan('agent.run', {}, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
  });

  it('links AGENT -> LLM (startSpan) -> TOOL parent-child spans and records errors', async () => {
    const exporter = new InMemorySpanExporter();
    const tracing = TracingService.createForTest({
      enabled: true,
      serviceName: 'test-api',
      projectName: 'test-project',
      spanProcessor: new SimpleSpanProcessor(exporter),
    });
    services.push(tracing);

    await tracing.withSpan(
      'agent.run',
      { 'openinference.span.kind': 'AGENT', 'session.id': 'sess-1' },
      async () => {
        const llmSpan = tracing.startSpan('llm.round', {
          'openinference.span.kind': 'LLM',
          'harness.round': 1,
        });
        tracing.setAttributes(llmSpan, { 'harness.ttft_ms': 120 });
        llmSpan?.end();

        await tracing.withSpan(
          'tool.execute',
          { 'openinference.span.kind': 'TOOL', 'tool.name': 'bash' },
          async () => 'ok',
        );
      },
    );

    await expect(
      tracing.withSpan('failing.span', {}, async () => {
        throw new Error('upstream failed');
      }),
    ).rejects.toThrow('upstream failed');

    const spans = exporter.getFinishedSpans();
    const agentSpan = spans.find((s) => s.name === 'agent.run');
    const llmSpan = spans.find((s) => s.name === 'llm.round');
    const toolSpan = spans.find((s) => s.name === 'tool.execute');
    const failedSpan = spans.find((s) => s.name === 'failing.span');

    expect(agentSpan).toBeDefined();
    expect(llmSpan).toBeDefined();
    expect(toolSpan).toBeDefined();
    expect(failedSpan).toBeDefined();

    expect(llmSpan!.spanContext().traceId).toBe(agentSpan!.spanContext().traceId);
    expect(llmSpan!.parentSpanContext?.spanId).toBe(agentSpan!.spanContext().spanId);
    expect(llmSpan!.attributes['harness.ttft_ms']).toBe(120);

    expect(toolSpan!.spanContext().traceId).toBe(agentSpan!.spanContext().traceId);
    expect(toolSpan!.parentSpanContext?.spanId).toBe(agentSpan!.spanContext().spanId);
    expect(toolSpan!.attributes['tool.name']).toBe('bash');

    expect(failedSpan!.status.code).toBe(SpanStatusCode.ERROR);
    expect(failedSpan!.status.message).toBe('upstream failed');
  });
});
