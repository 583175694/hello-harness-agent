import { expect, it } from 'vitest';
import { marketAnswerParts, marketPlainText } from '../src/market-answer.js';
const available = new Set(['overview', '000001.SH', 'breadth'] as const);
const marker = '[[chart:000001.SH]]';
it('waits for a closed line and hides every prefix during streaming', () => {
  for (let i = 1; i <= marker.length; i++) {
    expect(marketAnswerParts('结论\n\n' + marker.slice(0, i), available, 'streaming')).toEqual([
      { kind: 'text', content: '结论' },
    ]);
  }
  const response = '结论\n\n' + marker + '\n\n解读';
  expect(marketAnswerParts(response, available, 'pending')).toEqual([
    { kind: 'text', content: '结论\n\n\n\n解读' },
  ]);
  expect(marketAnswerParts(response, available, 'streaming')).toEqual([
    { kind: 'text', content: '结论' },
    { kind: 'chart', id: '000001.SH' },
    { kind: 'text', content: '\n解读' },
  ]);
  expect(marketAnswerParts(response, available, 'complete')).toEqual(
    marketAnswerParts(response, available, 'streaming'),
  );
  expect(marketPlainText(response, available)).toContain('【上证指数走势】');
});
it('ignores unavailable and duplicate ids and preserves code examples', () => {
  const example = '~~~txt\n' + marker + '\n~~~';
  const response = [example, marker, marker, '[[chart:missing]]', '[[chart:breadth]]'].join('\n');
  expect(marketAnswerParts(response, available, 'complete')).toEqual([
    { kind: 'text', content: example },
    { kind: 'chart', id: '000001.SH' },
    { kind: 'chart', id: 'breadth' },
  ]);
  expect(marketAnswerParts(marker, available, 'process')).toEqual([]);
  expect(marketAnswerParts('未完成\n[[chart:bre', available, 'stopped')).toEqual([
    { kind: 'text', content: '未完成' },
  ]);
});
it('only falls back after completion and never moves the existing text', () => {
  for (const phase of ['pending', 'streaming', 'stopped'] as const)
    expect(marketAnswerParts('摘要', available, phase)).toEqual([
      { kind: 'text', content: '摘要' },
    ]);
  expect(marketAnswerParts('摘要', available, 'complete')).toEqual([
    { kind: 'text', content: '摘要' },
    { kind: 'chart', id: 'overview' },
  ]);
});
it('fills independent charts once on completion and prioritizes rankings over incidental breadth', () => {
  const allowed = new Set(['flow', 'rankings', 'breadth'] as const);
  expect(marketAnswerParts('[[chart:flow]]', allowed, 'complete')).toEqual([
    { kind: 'chart', id: 'flow' },
    { kind: 'chart', id: 'rankings' },
  ]);
  expect(marketAnswerParts('涨跌家数', new Set(['breadth']), 'complete').at(-1)).toEqual({
    kind: 'chart',
    id: 'breadth',
  });
});
