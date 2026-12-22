import { describe, expect, it } from 'vitest';
import type { MessageWidget } from '@harness/agent-protocol';
import { parseAnswerSlots, slotsToPlainText } from '../src/answer-slots.js';

const widgets: MessageWidget[] = [
  {
    id: 'overview',
    type: 'market.overview',
    version: 1,
    title: '指数走势',
    data: {},
    fallback: { text: '【指数走势】', placement: 'append-if-empty', priority: 50 },
  },
  {
    id: '000001.SH',
    type: 'market.index',
    version: 1,
    title: '上证指数走势',
    data: {},
    fallback: { text: '【上证指数走势】', placement: 'none' },
  },
  {
    id: 'sales-bar',
    type: 'bi.bar',
    version: 1,
    title: '门店销售额排名',
    data: { categories: ['A', 'B'], values: [10, 20] },
    fallback: { text: '【门店销售额排名】', placement: 'append', priority: 10 },
  },
];

describe('parseAnswerSlots', () => {
  it('buffers partial [[slot: and legacy [[chart: prefixes during streaming', () => {
    for (const marker of ['[[slot:000001.SH]]', '[[chart:000001.SH]]']) {
      for (let i = 1; i <= marker.length; i++) {
        expect(parseAnswerSlots('结论\n\n' + marker.slice(0, i), widgets, 'streaming')).toEqual([
          { kind: 'text', content: '结论' },
        ]);
      }
      const response = '结论\n\n' + marker + '\n\n解读';
      expect(parseAnswerSlots(response, widgets, 'pending')).toEqual([
        { kind: 'text', content: '结论\n\n\n\n解读' },
      ]);
      expect(parseAnswerSlots(response, widgets, 'streaming')).toEqual([
        { kind: 'text', content: '结论' },
        { kind: 'slot', id: '000001.SH' },
        { kind: 'text', content: '\n解读' },
      ]);
    }
  });

  it('preserves code blocks, deduplicates ids, and converts to plain text', () => {
    const example = '```md\n[[slot:000001.SH]]\n```';
    const response = [example, '[[slot:000001.SH]]', '[[slot:000001.SH]]', '[[slot:missing]]'].join('\n');
    expect(parseAnswerSlots(response, widgets, 'streaming')).toEqual([
      { kind: 'text', content: example },
      { kind: 'slot', id: '000001.SH' },
    ]);
    expect(slotsToPlainText('正文\n\n[[slot:sales-bar]]', widgets)).toBe('正文\n【门店销售额排名】');
  });

  it('appends primary fallback widgets and only uses append-if-empty when no slot is rendered', () => {
    expect(parseAnswerSlots('分析完成', widgets, 'complete')).toEqual([
      { kind: 'text', content: '分析完成' },
      { kind: 'slot', id: 'sales-bar' },
    ]);
    expect(
      parseAnswerSlots('仅大盘分析', widgets.filter((w) => w.id !== 'sales-bar'), 'complete'),
    ).toEqual([
      { kind: 'text', content: '仅大盘分析' },
      { kind: 'slot', id: 'overview' },
    ]);
  });
});
