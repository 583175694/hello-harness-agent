import type { DeckPlan, ExportReportCheck, TableData } from '../types.js';

type Average = { page: number; label: string; unit: string; value: number };

// Integer observations with explicit units only. Avoid aggregate rows, percentages,
// mixed units, money and weighted averages whose denominators we cannot infer.
function averages(table: TableData, page: number): Average[] {
  if (
    table.rows.length < 2 ||
    table.rows.some((row) =>
      /合计|总计|平均|均值|保本线|盈亏平衡|基准线|目标值/u.test(row[0] ?? ''),
    )
  )
    return [];
  return table.headers.flatMap((label, col) => {
    if (!col) return [];
    const matches = table.rows.map((row) =>
      /^(\d{1,9})\s*(席|人|件|台|辆|份|家|次|笔|个|张|套|间)$/u.exec(row[col]?.trim() ?? ''),
    );
    const unit = matches[0]?.[2];
    if (!unit || matches.some((m) => m?.[2] !== unit)) return [];
    const value = matches.reduce((sum, m) => sum + Number(m?.[1]), 0) / matches.length;
    return Number.isInteger(value) ? [] : [{ page, label, unit, value }];
  });
}

// These are review candidates, never grounds for changing source figures or
// rejecting a valid deck. A subsection may intentionally start at a later number.
export function reviewPremiumPlan(plan: DeckPlan): ExportReportCheck[] {
  const { styleId } = plan.meta;
  if (!['quarterly-review', 'field-study', 'object-launch'].includes(styleId)) return [];
  const checks: ExportReportCheck[] = [];
  const warn = (code: string, detail: string) =>
    checks.push({ code, level: 'warn', passed: false, detail });
  const tables = plan.slides.flatMap((slide, i) =>
    slide.layoutId === 'table' ? averages(slide.content.table as TableData, i + 1) : [],
  );
  let last = 0;
  const hasAgenda = plan.slides.some((s) => s.layoutId === 'agenda');
  for (const [i, slide] of plan.slides.entries()) {
    const c = slide.content;
    if (
      slide.layoutId === 'section' &&
      styleId !== 'object-launch' &&
      typeof c.number === 'string' &&
      /^\d{1,2}$/u.test(c.number)
    ) {
      const n = Number(c.number);
      if (n !== last + 1 && (last || !hasAgenda))
        warn(
          'section_sequence',
          `第${i + 1}页为章节 ${c.number}，请核对是否有跳号。若是节选则保留原编号。`,
        );
      last = n;
    }
    const text = [c.title, c.subtitle, c.columns, c.points, c.actions]
      .flat()
      .filter((v) => typeof v === 'string')
      .join('\n');
    for (const match of text.matchAll(
      /(?:平均|均值)(?:为|是)?\s*(\d+)\s*([席人件台辆份家次笔个张套间])/gu,
    )) {
      if (/(?:约|近|大概)\s*$/u.test(text.slice(0, match.index))) continue;
      const candidates = tables.filter(
        (t) => t.unit === match[2] && Math.round(t.value) === Number(match[1]),
      );
      const ref = candidates[0];
      if (candidates.length === 1 && ref)
        warn(
          'rounded_mean',
          `第${i + 1}页的“${match[0]}”可能为取整值。第${ref.page}页“${ref.label}”列算术平均为 ${Number(ref.value.toFixed(4))} ${ref.unit}。如口径一致请标明约数或保留精度。`,
        );
    }
    if (styleId === 'object-launch' && /本页只|草案未给出|本草案未|待补[充：]|尚未给出/u.test(text))
      warn('editorial_copy', `第${i + 1}页疑似含制作备注，请核对后移除不面向受众的内容。`);
  }
  return checks;
}
