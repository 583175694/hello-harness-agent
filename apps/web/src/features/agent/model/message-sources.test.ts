import { describe, expect, it } from 'vitest';

import {
  extractTrailingAutoSourceSection,
  pickPreviewDomains,
  resolveMessageSources,
  sourceFaviconUrl,
  sourceMonogram,
} from './message-sources';

describe('extractTrailingAutoSourceSection', () => {
  it('strips trailing ### 搜索线索 bullet links and parses escaped titles', () => {
    const input = [
      '报告总结完毕。',
      '',
      '### 搜索线索',
      '',
      '- [\\[2025\\] 美容行业报告](https://www.chinabgao.com/report/1.html)',
      '- [中研网分析](https://www.askci.com/news/2.html)',
    ].join('\n');

    const result = extractTrailingAutoSourceSection(input);
    expect(result.content).toBe('报告总结完毕。');
    expect(result.extractedSources).toEqual([
      {
        id: 'E1',
        title: '[2025] 美容行业报告',
        url: 'https://www.chinabgao.com/report/1.html',
        domain: 'chinabgao.com',
        kind: 'clue',
        used: false,
      },
      {
        id: 'E2',
        title: '中研网分析',
        url: 'https://www.askci.com/news/2.html',
        domain: 'askci.com',
        kind: 'clue',
        used: false,
      },
    ]);
  });

  it('strips trailing ### 搜索来源 as fetched sources', () => {
    const input = '正文。\n\n### 搜索来源\n\n- [来源一](https://example.org/a)';
    const result = extractTrailingAutoSourceSection(input);
    expect(result.content).toBe('正文。');
    expect(result.extractedSources[0]).toMatchObject({
      title: '来源一',
      domain: 'example.org',
      kind: 'fetched',
    });
  });

  it('keeps headings followed by prose or non-trailing sections untouched', () => {
    const input = '正文。\n\n### 搜索线索\n\n这里是一段普通说明。\n\n- [来源](https://example.com)';
    expect(extractTrailingAutoSourceSection(input)).toEqual({
      content: input,
      extractedSources: [],
    });

    const midSection = '### 搜索线索\n\n- [来源](https://example.com)\n\n后续结论。';
    expect(extractTrailingAutoSourceSection(midSection)).toEqual({
      content: midSection,
      extractedSources: [],
    });
  });
});

describe('resolveMessageSources', () => {
  it('deduplicates by canonical URL and (title, domain) while preferring fetched and used entries', () => {
    const resolved = resolveMessageSources(
      [
        {
          id: 'R1',
          title: '2025年美容院市场分析_报告大厅',
          url: 'http://www.chinabgao.com/report/1/',
          domain: 'chinabgao.com',
          excerpt: '线索摘要',
          time: '',
          kind: 'clue',
          used: false,
        },
        {
          id: 'R2',
          title: '2025年美容院市场分析_报告大厅',
          url: 'https://chinabgao.com/report/2',
          domain: 'chinabgao.com',
          excerpt: '',
          time: '',
          kind: 'clue',
          used: false,
        },
        {
          id: 'F1',
          title: '2025年美容院市场分析_报告大厅',
          url: 'https://chinabgao.com/report/1',
          domain: 'chinabgao.com',
          excerpt: '已读正文',
          time: '',
          kind: 'fetched',
          used: true,
        },
        {
          id: 'R3',
          title: '中研网市场规模',
          url: 'https://www.askci.com/news/3',
          domain: 'askci.com',
          excerpt: '摘要三',
          time: '',
          kind: 'clue',
          used: true,
        },
      ],
      [
        {
          id: 'E1',
          title: '中研网市场规模',
          url: 'https://askci.com/news/3/',
          domain: 'askci.com',
          kind: 'clue',
          used: false,
        },
      ],
    );

    expect(resolved).toHaveLength(2);
    expect(resolved[0]).toMatchObject({
      id: 'F1',
      kind: 'fetched',
      used: true,
      excerpt: '已读正文',
    });
    expect(resolved[1]).toMatchObject({
      id: 'R3',
      kind: 'clue',
      used: true,
      excerpt: '摘要三',
    });
  });
});

describe('pickPreviewDomains / sourceFaviconUrl / sourceMonogram', () => {
  it('picks up to 3 distinct domains for overlapping favicons', () => {
    const sources = [
      { id: '1', title: 'A1', url: 'https://a.com/1', domain: 'a.com', kind: 'clue' as const },
      { id: '2', title: 'A2', url: 'https://www.a.com/2', domain: 'www.a.com', kind: 'clue' as const },
      { id: '3', title: 'B1', url: 'https://b.com/1', domain: 'b.com', kind: 'clue' as const },
      { id: '4', title: 'C1', url: 'https://c.com/1', domain: 'c.com', kind: 'clue' as const },
      { id: '5', title: 'D1', url: 'https://d.com/1', domain: 'd.com', kind: 'clue' as const },
    ];
    expect(pickPreviewDomains(sources, 3).map((s) => s.id)).toEqual(['1', '3', '4']);
  });

  it('builds origin /favicon.ico URLs only for http(s)', () => {
    expect(sourceFaviconUrl('https://www.chinabgao.com/report/1.html')).toBe(
      'https://www.chinabgao.com/favicon.ico',
    );
    expect(sourceFaviconUrl('javascript:alert(1)')).toBeUndefined();
  });

  it('generates deterministic monogram letter and toneIndex in 0..5', () => {
    const first = sourceMonogram('chinabgao.com', '报告大厅');
    const second = sourceMonogram('www.chinabgao.com', '报告大厅');
    expect(first).toEqual(second);
    expect(first.letter).toBe('C');
    expect(first.toneIndex).toBeGreaterThanOrEqual(0);
    expect(first.toneIndex).toBeLessThanOrEqual(5);
  });
});
