import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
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

  it('exposes 12 unique theme presets with prompt guidance', () => {
    expect(PPT_THEME_LIST).toHaveLength(12);
    const ids = new Set(PPT_THEME_LIST.map((t) => t.id));
    expect(ids.size).toBe(12);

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

  it('renders all 6 themes passing lintPresentationHtml and runF1StaticChecks', () => {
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
