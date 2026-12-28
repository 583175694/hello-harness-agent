import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  buildDeck,
  inlineLocalMediaImages,
  PPT_THEME_LIST,
  PPT_THEMES,
  defaultStyleSpec,
  formatThemePromptGuidance,
  getPptTheme,
  lintPresentationHtml,
  renderDeckToHtml,
  resolveStyleSpec,
} from '../src/index.js';
import { runF1StaticChecks } from '../src/preflight/f1-static.js';
import { deckPlanSchema, FONT_FAMILY_BLACKLIST } from '../src/types.js';

const fixturePath = join(
  dirname(fileURLToPath(import.meta.url)),
  '../fixtures/sample-10-cn/deck-plan.json',
);

describe('PPT themes', () => {
  const basePlan = deckPlanSchema.parse(JSON.parse(readFileSync(fixturePath, 'utf8')));

  it('exposes three unique theme presets with prompt guidance', () => {
    expect(PPT_THEME_LIST).toHaveLength(3);
    const ids = new Set(PPT_THEME_LIST.map((t) => t.id));
    expect(ids).toEqual(new Set(['field-study', 'object-launch', 'quarterly-review']));

    for (const theme of PPT_THEME_LIST) {
      expect(PPT_THEMES[theme.id]).toEqual(theme);
      expect(theme.name.length).toBeGreaterThan(0);
      expect(theme.promptGuidance.visualGrammar.length).toBeGreaterThan(10);
      expect(theme.promptGuidance.coverSnippet).toContain('class="slide"');
    }
  });

  it('resolves known theme IDs and falls back to defaultStyleSpec for freestyle/unknown', () => {
    expect(resolveStyleSpec('default')).toBe(defaultStyleSpec);
    expect(resolveStyleSpec('freestyle')).toBe(defaultStyleSpec);
    expect(resolveStyleSpec('harness-default-zh')).toBe(defaultStyleSpec);
    expect(resolveStyleSpec('non-existent-style')).toBe(defaultStyleSpec);
    expect(resolveStyleSpec(undefined)).toBe(defaultStyleSpec);

    for (const theme of PPT_THEME_LIST) {
      expect(resolveStyleSpec(theme.id)).toEqual(theme.style);
      expect(getPptTheme(theme.id)).toEqual(theme);
    }
  });

  it('formats prompt guidance only for known preset themes', () => {
    expect(formatThemePromptGuidance('freestyle')).toBeUndefined();
    expect(formatThemePromptGuidance('default')).toBeUndefined();
    for (const theme of PPT_THEME_LIST) {
      const guidance = formatThemePromptGuidance(theme.id);
      expect(guidance).toBeDefined();
      expect(guidance).toContain(theme.name);
      expect(guidance).toContain(theme.style.colors.primary);
    }
  });

  it('renders all themes passing lintPresentationHtml and runF1StaticChecks', () => {
    for (const theme of PPT_THEME_LIST) {
      const themedPlan = {
        ...basePlan,
        meta: { ...basePlan.meta, styleId: theme.id },
      };
      const html = renderDeckToHtml(themedPlan);

      const lint = lintPresentationHtml(html);
      expect(lint.passed, `${theme.id} lint issues: ${lint.issues.join('; ')}`).toBe(true);
      expect(lint.issues).toEqual([]);

      const f1 = runF1StaticChecks(html, themedPlan);
      expect(f1.passed, `${theme.id} f1 issues: ${f1.issues.join('; ')}`).toBe(true);

      for (const banned of FONT_FAMILY_BLACKLIST) {
        expect(html.includes(banned)).toBe(false);
      }
      expect(html).not.toContain('radial-gradient');
      expect(html).toContain(`data-cover-variant="${theme.style.coverVariant}"`);
      expect(html).toContain(theme.style.colors.background);
      expect(html).toContain(theme.style.colors.primary);
    }
  });
});

it('renders quarterly layouts from the real ten-page fixture, escaping supplied text', () => {
  const plan = deckPlanSchema.parse(
    JSON.parse(
      readFileSync(join(dirname(fixturePath), '../quarterly-review/deck-plan.json'), 'utf8'),
    ),
  );
  plan.slides[0]!.content.title = '<unsafe>';
  const html = renderDeckToHtml(plan);
  expect(html).toContain('&lt;unsafe&gt;');
  expect(html).not.toContain('<unsafe>');
  expect(html.match(/<table /g)).toHaveLength(2);
  expect(html.match(/class="bar"/g)).toHaveLength(3);
  for (const variant of ['columns', 'rows', 'lead', 'decisions', 'chapter', 'index']) {
    expect(html).toContain('class="' + variant + '"');
  }
  expect(runF1StaticChecks(html, plan).issues).toEqual([]);
  expect(lintPresentationHtml(html).issues).toEqual([]);
  plan.slides[6]!.content.columns = ['−5%', '6%', '8%'];
  const mixed = renderDeckToHtml(plan);
  expect(mixed).not.toContain('class="bar"');
  expect(mixed).toContain('−5%');
});

describe.each(['field-study', 'object-launch'])('%s sample', (styleId) => {
  const dir = join(dirname(fixturePath), '..', styleId);
  const readPlan = () =>
    deckPlanSchema.parse(JSON.parse(readFileSync(join(dir, 'deck-plan.json'), 'utf8')));
  it('renders all ten slides and embeds the local photos without changing literal references', async () => {
    const plan = readPlan();
    expect(plan.meta.styleId).toBe(styleId);
    expect(plan.slides).toHaveLength(10);
    plan.slides[0]!.content.title = '<unsafe> ' + plan.slides[0]!.content.image;
    const html = renderDeckToHtml(plan);
    expect(runF1StaticChecks(html, plan).issues).toEqual([]);
    expect(lintPresentationHtml(html).issues).toEqual([]);
    const media = await inlineLocalMediaImages(html, {
      mediaCacheDir: join(dir, 'images'),
      imageSourcesOnly: true,
    });
    expect(media.inlinedCount).toBe(styleId === 'field-study' ? 4 : 8);
    expect(media.missingFiles).toEqual([]);
    expect(media.html).toContain('&lt;unsafe&gt; /api/media/images/');
    expect(media.html).not.toContain('<img src="/api');
    expect(media.html).toContain('<img src="data:image/jpeg;base64,');
    if (styleId === 'field-study') {
      expect(html.match(/class="rate-bar /g)).toHaveLength(4);
      const table = plan.slides[3]!.content.table as { rows: string[][] };
      table.rows[0]![3] = '—';
      expect(renderDeckToHtml(plan)).not.toContain('class="rate-bar ');
    }
  });
  it('rejects untrusted image sources', () => {
    const plan = readPlan();
    for (const image of [
      'https://example.com/photo.jpg',
      '/api/media/images/../a-b.jpg',
      'file:///tmp/a-b.jpg',
    ]) {
      plan.slides[0]!.content.image = image;
      expect(() => renderDeckToHtml(plan)).toThrow('Invalid cached image');
    }
  });
  it('reports missing images before conversion', async () => {
    const outDir = await mkdtemp(join(tmpdir(), 'ppt-missing-'));
    try {
      const result = await buildDeck({ plan: readPlan(), outDir, unpackScriptPath: '' });
      expect(result.report.failureCode).toBe('missing_media_image');
      expect(result.pptxBuffer).toBeUndefined();
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  });
});

it('keeps template planning instructions separate from free HTML examples', () => {
  for (const [id, keyword] of [
    ['field-study', '替代解释'],
    ['object-launch', '预留结束图'],
    ['quarterly-review', '同口径前后比较'],
  ] as const) {
    const guidance = formatThemePromptGuidance(id);
    expect(guidance).toContain(keyword);
    expect(guidance).not.toContain('<section');
  }
  expect(formatThemePromptGuidance('honey-orange-memo')).toBeUndefined();
});

it('normalizes cached image objects only and preserves explicit alt text', () => {
  const plan = JSON.parse(
    readFileSync(join(dirname(fixturePath), '../object-launch/deck-plan.json'), 'utf8'),
  );
  const c = plan.slides[0].content;
  const src = c.image;
  c.image = { src, alt: 'model' };
  expect(deckPlanSchema.parse(plan).slides[0]?.content).toMatchObject({ image: src, alt: c.alt });
  delete c.alt;
  expect(deckPlanSchema.parse(plan).slides[0]?.content).toMatchObject({ image: src, alt: 'model' });
  for (const bad of [
    { src: 'file:///a.jpg' },
    { src: 'https://example.org/a.jpg' },
    { src, style: 'bad' },
  ]) {
    c.image = bad;
    expect(deckPlanSchema.safeParse(plan).success).toBe(false);
  }
});

it('falls back to full-width tables for multi-column research specs', () => {
  const plan = deckPlanSchema.parse(
    JSON.parse(readFileSync(join(dirname(fixturePath), '../field-study/deck-plan.json'), 'utf8')),
  );
  plan.slides[3]!.content.variant = 'specs';
  expect(renderDeckToHtml(plan)).not.toContain('class="exhibit specs"');
});

it('adds a rate comparison to compact research tables without a variant, excluding totals', () => {
  const plan = deckPlanSchema.parse(
    JSON.parse(readFileSync(join(dirname(fixturePath), '../field-study/deck-plan.json'), 'utf8')),
  );
  const c = plan.slides[3]!.content;
  delete c.variant;
  const table = {
    headers: ['时段', '在座', '暂离', '空座', '空座率'],
    rows: [
      ['9点', '120', '20', '60', '30%'],
      ['11点', '154', '36', '10', '5%'],
    ],
  };
  c.table = table;
  expect(renderDeckToHtml(plan).match(/class="rate-bar /g)).toHaveLength(2);
  table.rows.push(['合计', '274', '56', '70', '17.5%']);
  expect(renderDeckToHtml(plan)).not.toContain('class="rate-bar ');
});
