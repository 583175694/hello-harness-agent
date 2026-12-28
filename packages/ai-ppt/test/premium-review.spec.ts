import { describe, expect, it } from 'vitest';
import { reviewPremiumPlan } from '../src/preflight/premium-review.js';
import { deckPlanSchema } from '../src/types.js';
function sample() {
  return deckPlanSchema.parse({
    version: 1,
    meta: {
      title: '调研',
      language: 'zh-CN',
      aspectRatio: '16:9',
      audience: '馆长',
      styleId: 'field-study',
    },
    slides: [
      {
        id: 'a',
        kind: 'content',
        layoutId: 'table',
        claim: '记录',
        content: {
          table: {
            headers: ['时段', '空座'],
            rows: [
              ['早', '20席'],
              ['午', '36席'],
              ['晚', '48席'],
              ['夜', '25席'],
            ],
          },
        },
      },
      {
        id: 'b',
        kind: 'section',
        layoutId: 'section',
        claim: '方案',
        content: { title: '建议', number: '04' },
      },
      {
        id: 'c',
        kind: 'closing',
        layoutId: 'conclusion',
        claim: '试行',
        content: { points: ['平均32席'] },
      },
    ],
  });
}
describe('premium plan review', () => {
  it('flags a skipped section and a potentially rounded mean without editing data', () => {
    const plan = sample();
    const before = structuredClone(plan);
    const checks = reviewPremiumPlan(plan);
    expect(checks.map((c) => c.code)).toEqual(['section_sequence', 'rounded_mean']);
    expect(checks.every((c) => c.level === 'warn')).toBe(true);
    expect(checks[1]?.detail).toContain('32.25');
    expect(plan).toEqual(before);
  });
  it('ignores approximations, exact values, unrelated units and nonnumeric chapter titles', () => {
    const plan = sample();
    plan.slides[1]!.content.number = '两周';
    plan.slides[2]!.content.points = ['平均约32席', '约平均32席', '平均32.25席', '平均32台'];
    expect(reviewPremiumPlan(plan)).toEqual([]);
  });
  it('leaves product specs alone and flags production notes', () => {
    const plan = sample();
    plan.meta.styleId = 'object-launch';
    plan.slides[2]!.content.points = ['本草案未给出售价'];
    expect(reviewPremiumPlan(plan).map((c) => c.code)).toEqual(['editorial_copy']);
    plan.meta.styleId = 'default';
    expect(reviewPremiumPlan(plan)).toEqual([]);
  });
});
