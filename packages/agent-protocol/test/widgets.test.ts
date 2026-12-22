import { describe, expect, it } from 'vitest';
import {
  assistantToolActivityBlockSchema,
  externalToolResultSchema,
  messageWidgetSchema,
} from '../src/index.js';

describe('MessageWidget protocol contracts', () => {
  it('validates a generic MessageWidget and rejects invalid versions', () => {
    const valid = messageWidgetSchema.parse({
      id: 'w1',
      type: 'bi.bar',
      version: 1,
      title: '门店销售额',
      data: { categories: ['A', 'B'], values: [10, 20] },
      fallback: { text: 'A: 10, B: 20', placement: 'append', priority: 10 },
      sources: [{ toolCallId: 'call-1' }],
    });
    expect(valid.id).toBe('w1');
    expect(() =>
      messageWidgetSchema.parse({ id: 'w1', type: 'bi.bar', version: 0, title: 'x', data: {} }),
    ).toThrow();
  });

  it('supports widgets on externalToolResultSchema and assistantToolActivityBlockSchema', () => {
    const widget = {
      id: 'overview',
      type: 'market.overview',
      version: 1,
      title: '主要指数',
      data: { series: [] },
    };
    const res = externalToolResultSchema.parse({ preview: 'ok', widgets: [widget] });
    expect(res.widgets).toHaveLength(1);
    const block = assistantToolActivityBlockSchema.parse({
      id: 'b1',
      type: 'tool_activity',
      toolCallId: 'c1',
      toolName: 'external_tool',
      status: 'completed',
      title: '行情',
      startedAt: new Date().toISOString(),
      widgets: [widget],
    });
    expect(block.widgets?.[0]?.type).toBe('market.overview');
  });
});
