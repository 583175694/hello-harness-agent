import { z } from 'zod';
import { resolveStyleSpec } from '../data/themes.js';
import { FONT_FAMILY } from '../types.js';

export const pptChartSeriesSchema = z.object({
  name: z.string().min(1),
  values: z.array(z.number().finite()).min(1),
});

export const ganttTaskSchema = z.object({
  label: z.string().min(1),
  start: z.number().min(0),
  end: z.number().min(0),
  milestone: z.boolean().optional(),
  status: z.string().optional(),
});

export const pptChartSpecSchema = z
  .object({
    type: z.enum([
      'bar',
      'horizontal-bar',
      'stacked-bar',
      'line',
      'donut',
      'waterfall',
      'gantt',
      'funnel',
      'radar',
    ]),
    title: z.string().optional(),
    unit: z.string().optional(),
    width: z.number().min(220).max(1200).optional(),
    height: z.number().min(160).max(640).optional(),
    labels: z.array(z.string()).min(1),
    series: z.array(pptChartSeriesSchema).optional(),
    centerLabel: z.string().optional(),
    tasks: z.array(ganttTaskSchema).optional(),
  })
  .superRefine((val, ctx) => {
    if (val.type === 'gantt') {
      const hasTasks = Boolean(val.tasks && val.tasks.length > 0);
      const hasSeries = Boolean(val.series && val.series.length > 0);
      if (!hasTasks && !hasSeries) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['tasks'],
          message: 'gantt chart requires either non-empty tasks or series',
        });
      }
    } else if (!val.series || val.series.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['series'],
        message: 'series must contain at least 1 item',
      });
    }
  });

export type PptChartSpec = z.infer<typeof pptChartSpecSchema>;

const DEFAULT_PALETTE = ['#1a4d8f', '#2d6bb3', '#c45c26', '#0f766e', '#64748b'];

function esc(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function fmtNum(val: number, unit?: string): string {
  const abs = Math.abs(val);
  let numStr: string;
  if (Number.isInteger(val)) {
    numStr = String(val);
  } else if (abs >= 100) {
    numStr = val.toFixed(0);
  } else if (abs >= 10) {
    numStr = Number(val.toFixed(1)).toString();
  } else {
    numStr = Number(val.toFixed(2)).toString();
  }
  return unit ? `${numStr}${unit}` : numStr;
}

function niceMax(rawMax: number): number {
  if (rawMax <= 0) return 10;
  const exp = Math.floor(Math.log10(rawMax));
  const pow = 10 ** exp;
  const norm = rawMax / pow;
  let step = 10;
  if (norm <= 1.2) step = 1.2;
  else if (norm <= 1.5) step = 1.5;
  else if (norm <= 2) step = 2;
  else if (norm <= 2.5) step = 2.5;
  else if (norm <= 3) step = 3;
  else if (norm <= 4) step = 4;
  else if (norm <= 5) step = 5;
  else if (norm <= 6) step = 6;
  else if (norm <= 8) step = 8;
  return step * pow;
}

function renderLegend(
  names: string[],
  palette: string[],
  textColor: string,
  startX: number,
  y: number,
): string {
  let cursor = startX;
  return names
    .map((name, i) => {
      const color = palette[i % palette.length]!;
      const item =
        `<rect x="${cursor}" y="${y - 9}" width="10" height="10" rx="2" fill="${color}"/>` +
        `<text x="${cursor + 15}" y="${y}" font-size="11" fill="${textColor}">${esc(name)}</text>`;
      cursor += Math.max(64, name.length * 11 + 28);
      return item;
    })
    .join('');
}

function renderBarChart(
  spec: PptChartSpec,
  w: number,
  h: number,
  palette: string[],
  colors: { text: string; muted: string; grid: string },
): string {
  const seriesList = spec.series ?? [];
  const hasLegend = seriesList.length > 1;
  const topPad = (spec.title ? 34 : 16) + (hasLegend ? 22 : 0);
  const leftPad = 48;
  const rightPad = 20;
  const bottomPad = 36;
  const plotW = w - leftPad - rightPad;
  const plotH = h - topPad - bottomPad;

  const allVals = seriesList.flatMap((s) => s.values);
  const maxVal = niceMax(Math.max(0, ...allVals));
  const ticks = 4;

  const gridLines: string[] = [];
  for (let i = 0; i <= ticks; i++) {
    const ratio = i / ticks;
    const y = topPad + plotH - ratio * plotH;
    const val = maxVal * ratio;
    gridLines.push(
      `<line x1="${leftPad}" y1="${y.toFixed(1)}" x2="${w - rightPad}" y2="${y.toFixed(1)}" stroke="${colors.grid}" stroke-width="1"/>` +
        `<text x="${leftPad - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="${colors.muted}">${esc(fmtNum(val))}</text>`,
    );
  }

  const groupCount = spec.labels.length;
  const seriesCount = seriesList.length;
  const groupW = plotW / Math.max(1, groupCount);
  const innerW = Math.min(groupW * 0.72, seriesCount * 42);
  const barGap = seriesCount > 1 ? 4 : 0;
  const barW = Math.max(10, (innerW - barGap * (seriesCount - 1)) / seriesCount);

  const bars: string[] = [];
  spec.labels.forEach((label, gIdx) => {
    const groupCenter = leftPad + groupW * (gIdx + 0.5);
    const totalInner = barW * seriesCount + barGap * (seriesCount - 1);
    const startX = groupCenter - totalInner / 2;

    seriesList.forEach((s, sIdx) => {
      const val = Math.max(0, s.values[gIdx] ?? 0);
      const barH = Math.max(2, (val / maxVal) * plotH);
      const x = startX + sIdx * (barW + barGap);
      const y = topPad + plotH - barH;
      const color = palette[sIdx % palette.length]!;
      bars.push(
        `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3" fill="${color}"/>` +
          `<text x="${(x + barW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="${colors.text}">${esc(fmtNum(val, spec.unit))}</text>`,
      );
    });

    bars.push(
      `<text x="${groupCenter.toFixed(1)}" y="${(topPad + plotH + 20).toFixed(1)}" text-anchor="middle" font-size="12" fill="${colors.text}">${esc(label)}</text>`,
    );
  });

  const titleEl = spec.title
    ? `<text x="${leftPad}" y="22" font-size="14" font-weight="700" fill="${colors.text}">${esc(spec.title)}</text>`
    : '';
  const legendEl = hasLegend
    ? renderLegend(
        seriesList.map((s) => s.name),
        palette,
        colors.muted,
        leftPad,
        spec.title ? 44 : 20,
      )
    : '';

  return titleEl + legendEl + gridLines.join('') + bars.join('');
}

function renderStackedBarChart(
  spec: PptChartSpec,
  w: number,
  h: number,
  palette: string[],
  colors: { text: string; muted: string; grid: string },
): string {
  const seriesList = spec.series ?? [];
  const hasLegend = seriesList.length > 1;
  const topPad = (spec.title ? 34 : 16) + (hasLegend ? 22 : 0);
  const leftPad = 48;
  const rightPad = 20;
  const bottomPad = 36;
  const plotW = w - leftPad - rightPad;
  const plotH = h - topPad - bottomPad;

  const totals = spec.labels.map((_, gIdx) =>
    seriesList.reduce((sum, s) => sum + Math.max(0, s.values[gIdx] ?? 0), 0),
  );
  const maxVal = niceMax(Math.max(0, ...totals));
  const ticks = 4;

  const gridLines: string[] = [];
  for (let i = 0; i <= ticks; i++) {
    const ratio = i / ticks;
    const y = topPad + plotH - ratio * plotH;
    const val = maxVal * ratio;
    gridLines.push(
      `<line x1="${leftPad}" y1="${y.toFixed(1)}" x2="${w - rightPad}" y2="${y.toFixed(1)}" stroke="${colors.grid}" stroke-width="1"/>` +
        `<text x="${leftPad - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="${colors.muted}">${esc(fmtNum(val))}</text>`,
    );
  }

  const groupCount = spec.labels.length;
  const groupW = plotW / Math.max(1, groupCount);
  const barW = Math.min(48, Math.max(18, groupW * 0.52));

  const bars: string[] = [];
  spec.labels.forEach((label, gIdx) => {
    const groupCenter = leftPad + groupW * (gIdx + 0.5);
    const x = groupCenter - barW / 2;
    let currentY = topPad + plotH;

    seriesList.forEach((s, sIdx) => {
      const val = Math.max(0, s.values[gIdx] ?? 0);
      if (val <= 0) return;
      const segH = Math.max(2, (val / maxVal) * plotH);
      currentY -= segH;
      const color = palette[sIdx % palette.length]!;
      bars.push(
        `<rect x="${x.toFixed(1)}" y="${currentY.toFixed(1)}" width="${barW.toFixed(1)}" height="${segH.toFixed(1)}" fill="${color}"/>`,
      );
    });

    const total = totals[gIdx] ?? 0;
    bars.push(
      `<text x="${groupCenter.toFixed(1)}" y="${(currentY - 6).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="${colors.text}">${esc(fmtNum(total, spec.unit))}</text>` +
        `<text x="${groupCenter.toFixed(1)}" y="${(topPad + plotH + 20).toFixed(1)}" text-anchor="middle" font-size="12" fill="${colors.text}">${esc(label)}</text>`,
    );
  });

  const titleEl = spec.title
    ? `<text x="${leftPad}" y="22" font-size="14" font-weight="700" fill="${colors.text}">${esc(spec.title)}</text>`
    : '';
  const legendEl = hasLegend
    ? renderLegend(
        seriesList.map((s) => s.name),
        palette,
        colors.muted,
        leftPad,
        spec.title ? 44 : 20,
      )
    : '';

  return titleEl + legendEl + gridLines.join('') + bars.join('');
}

function renderHorizontalBarChart(
  spec: PptChartSpec,
  w: number,
  h: number,
  palette: string[],
  colors: { text: string; muted: string; grid: string; track: string },
): string {
  const topPad = spec.title ? 40 : 16;
  const leftPad = 128;
  const rightPad = 68;
  const bottomPad = 16;
  const plotW = w - leftPad - rightPad;
  const plotH = h - topPad - bottomPad;

  const series = spec.series![0]!;
  const maxVal = niceMax(Math.max(0, ...series.values));
  const count = spec.labels.length;
  const rowH = plotH / Math.max(1, count);
  const barH = Math.min(26, Math.max(12, rowH * 0.56));

  const titleEl = spec.title
    ? `<text x="16" y="24" font-size="14" font-weight="700" fill="${colors.text}">${esc(spec.title)}</text>`
    : '';

  const rows = spec.labels.map((label, idx) => {
    const val = Math.max(0, series.values[idx] ?? 0);
    const cy = topPad + rowH * (idx + 0.5);
    const y = cy - barH / 2;
    const fillW = Math.max(4, (val / maxVal) * plotW);
    const color = palette[idx % palette.length]!;
    return (
      `<text x="${leftPad - 12}" y="${(cy + 4).toFixed(1)}" text-anchor="end" font-size="12" fill="${colors.text}">${esc(label)}</text>` +
      `<rect x="${leftPad}" y="${y.toFixed(1)}" width="${plotW.toFixed(1)}" height="${barH.toFixed(1)}" rx="4" fill="${colors.track}"/>` +
      `<rect x="${leftPad}" y="${y.toFixed(1)}" width="${fillW.toFixed(1)}" height="${barH.toFixed(1)}" rx="4" fill="${color}"/>` +
      `<text x="${(leftPad + fillW + 8).toFixed(1)}" y="${(cy + 4).toFixed(1)}" font-size="12" font-weight="600" fill="${colors.text}">${esc(fmtNum(val, spec.unit))}</text>`
    );
  });

  return titleEl + rows.join('');
}

function renderLineChart(
  spec: PptChartSpec,
  w: number,
  h: number,
  palette: string[],
  colors: { text: string; muted: string; grid: string; bg: string },
): string {
  const seriesList = spec.series ?? [];
  const hasLegend = seriesList.length > 1;
  const topPad = (spec.title ? 46 : 24) + (hasLegend ? 22 : 0);
  const leftPad = 48;
  const rightPad = 28;
  const bottomPad = 36;
  const plotW = w - leftPad - rightPad;
  const plotH = h - topPad - bottomPad;

  const allVals = seriesList.flatMap((s) => s.values);
  const maxVal = niceMax(Math.max(0, ...allVals));
  const ticks = 4;

  const gridLines: string[] = [];
  for (let i = 0; i <= ticks; i++) {
    const ratio = i / ticks;
    const y = topPad + plotH - ratio * plotH;
    const val = maxVal * ratio;
    gridLines.push(
      `<line x1="${leftPad}" y1="${y.toFixed(1)}" x2="${w - rightPad}" y2="${y.toFixed(1)}" stroke="${colors.grid}" stroke-width="1"/>` +
        `<text x="${leftPad - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="${colors.muted}">${esc(fmtNum(val))}</text>`,
    );
  }

  const count = spec.labels.length;
  const xForIndex = (idx: number) =>
    count <= 1 ? leftPad + plotW / 2 : leftPad + (idx / (count - 1)) * plotW;

  const xLabels = spec.labels
    .map(
      (lbl, idx) =>
        `<text x="${xForIndex(idx).toFixed(1)}" y="${(topPad + plotH + 22).toFixed(1)}" text-anchor="middle" font-size="12" fill="${colors.text}">${esc(lbl)}</text>`,
    )
    .join('');

  const lines = seriesList
    .map((s, sIdx) => {
      const color = palette[sIdx % palette.length]!;
      const pts = spec.labels.map((_, idx) => {
        const val = Math.max(0, s.values[idx] ?? 0);
        const x = xForIndex(idx);
        const y = topPad + plotH - (val / maxVal) * plotH;
        return { x, y, val };
      });
      const polyPoints = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      const dots = pts
        .map(
          (p) =>
            `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4.5" fill="${colors.bg}" stroke="${color}" stroke-width="2.5"/>` +
            (seriesList.length === 1
              ? `<text x="${p.x.toFixed(1)}" y="${(p.y - 10).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="${colors.text}">${esc(fmtNum(p.val, spec.unit))}</text>`
              : ''),
        )
        .join('');
      return `<polyline points="${polyPoints}" fill="none" stroke="${color}" stroke-width="2.5"/>` + dots;
    })
    .join('');

  const titleEl = spec.title
    ? `<text x="${leftPad}" y="22" font-size="14" font-weight="700" fill="${colors.text}">${esc(spec.title)}</text>`
    : '';
  const legendEl = hasLegend
    ? renderLegend(
        seriesList.map((s) => s.name),
        palette,
        colors.muted,
        leftPad,
        spec.title ? 44 : 20,
      )
    : '';

  return titleEl + legendEl + gridLines.join('') + xLabels + lines;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function donutArcPath(
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  startAngle: number,
  endAngle: number,
): string {
  const sweep = Math.min(359.5, Math.max(0.5, endAngle - startAngle));
  const effEnd = startAngle + sweep;
  const p1 = polarToCartesian(cx, cy, rOuter, startAngle);
  const p2 = polarToCartesian(cx, cy, rOuter, effEnd);
  const p3 = polarToCartesian(cx, cy, rInner, effEnd);
  const p4 = polarToCartesian(cx, cy, rInner, startAngle);
  const large = sweep > 180 ? 1 : 0;
  return [
    `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
    `A ${rOuter} ${rOuter} 0 ${large} 1 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
    `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
    `A ${rInner} ${rInner} 0 ${large} 0 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function renderDonutChart(
  spec: PptChartSpec,
  w: number,
  h: number,
  palette: string[],
  colors: { text: string; muted: string },
): string {
  const topPad = spec.title ? 34 : 12;
  const availH = h - topPad - 12;
  const rOuter = Math.min(availH * 0.44, w * 0.22);
  const rInner = rOuter * 0.58;
  const cx = Math.max(rOuter + 24, w * 0.28);
  const cy = topPad + availH / 2;

  const series = spec.series![0]!;
  const values = spec.labels.map((_, i) => Math.max(0, series.values[i] ?? 0));
  const total = values.reduce((sum, v) => sum + v, 0) || 1;

  let angle = 0;
  const slices: string[] = [];
  const legends: string[] = [];
  const legendX = cx + rOuter + 32;
  const legendStep = Math.min(34, Math.max(22, availH / Math.max(1, spec.labels.length)));
  const legendStartY = cy - ((spec.labels.length - 1) * legendStep) / 2;

  spec.labels.forEach((label, idx) => {
    const val = values[idx]!;
    const share = val / total;
    const deg = share * 360;
    const color = palette[idx % palette.length]!;
    if (deg > 0) {
      slices.push(
        `<path d="${donutArcPath(cx, cy, rOuter, rInner, angle, angle + deg)}" fill="${color}"/>`,
      );
    }
    angle += deg;

    const ly = legendStartY + idx * legendStep;
    const pct = `${(share * 100).toFixed(1)}%`;
    legends.push(
      `<rect x="${legendX.toFixed(1)}" y="${(ly - 9).toFixed(1)}" width="12" height="12" rx="3" fill="${color}"/>` +
        `<text x="${(legendX + 18).toFixed(1)}" y="${(ly + 1).toFixed(1)}" font-size="12" fill="${colors.text}">${esc(label)}</text>` +
        `<text x="${(w - 16).toFixed(1)}" y="${(ly + 1).toFixed(1)}" text-anchor="end" font-size="12" font-weight="600" fill="${colors.muted}">${esc(fmtNum(val, spec.unit))} (${pct})</text>`,
    );
  });

  const centerMain = spec.centerLabel ?? fmtNum(total, spec.unit);
  const centerEl =
    `<text x="${cx.toFixed(1)}" y="${(cy + 4).toFixed(1)}" text-anchor="middle" font-size="18" font-weight="700" fill="${colors.text}">${esc(centerMain)}</text>` +
    `<text x="${cx.toFixed(1)}" y="${(cy + 22).toFixed(1)}" text-anchor="middle" font-size="11" fill="${colors.muted}">${esc(series.name)}</text>`;

  const titleEl = spec.title
    ? `<text x="16" y="22" font-size="14" font-weight="700" fill="${colors.text}">${esc(spec.title)}</text>`
    : '';

  return titleEl + slices.join('') + centerEl + legends.join('');
}

function renderWaterfallChart(
  spec: PptChartSpec,
  w: number,
  h: number,
  palette: string[],
  colors: { text: string; muted: string; grid: string; primary: string },
): string {
  const topPad = spec.title ? 40 : 20;
  const leftPad = 52;
  const rightPad = 24;
  const bottomPad = 36;
  const plotW = w - leftPad - rightPad;
  const plotH = h - topPad - bottomPad;

  const series = spec.series![0]!;
  const count = spec.labels.length;
  // First bar is starting baseline, last bar is final total (or computed running total),
  // intermediate bars are positive/negative deltas.
  const segments: Array<{ start: number; end: number; delta: number; isTotal: boolean }> = [];
  let running = 0;
  let minVal = 0;
  let maxVal = 0;

  for (let i = 0; i < count; i++) {
    const raw = series.values[i] ?? 0;
    const isStart = i === 0;
    const isEnd = i === count - 1 && count > 2;
    if (isStart) {
      running = raw;
      segments.push({ start: 0, end: raw, delta: raw, isTotal: true });
    } else if (isEnd) {
      const totalVal = raw > 0 ? raw : running;
      segments.push({ start: 0, end: totalVal, delta: totalVal, isTotal: true });
    } else {
      const next = running + raw;
      segments.push({ start: running, end: next, delta: raw, isTotal: false });
      running = next;
    }
    const last = segments[segments.length - 1]!;
    minVal = Math.min(minVal, last.start, last.end);
    maxVal = Math.max(maxVal, last.start, last.end);
  }

  const ceiling = niceMax(Math.max(1, maxVal));
  const floor = minVal < 0 ? minVal * 1.1 : 0;
  const span = ceiling - floor || 1;
  const yFor = (v: number) => topPad + plotH - ((v - floor) / span) * plotH;

  const gridLines: string[] = [];
  for (let i = 0; i <= 4; i++) {
    const val = floor + (span * i) / 4;
    const y = yFor(val);
    gridLines.push(
      `<line x1="${leftPad}" y1="${y.toFixed(1)}" x2="${w - rightPad}" y2="${y.toFixed(1)}" stroke="${colors.grid}" stroke-width="1"/>` +
        `<text x="${leftPad - 8}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="11" fill="${colors.muted}">${esc(fmtNum(val))}</text>`,
    );
  }

  const stepW = plotW / Math.max(1, count);
  const barW = Math.min(48, Math.max(18, stepW * 0.54));
  const posColor = palette[1] ?? '#16A34A';
  const negColor = '#DC2626';

  const bars: string[] = [];
  segments.forEach((seg, idx) => {
    const cx = leftPad + stepW * (idx + 0.5);
    const x = cx - barW / 2;
    const yTop = yFor(Math.max(seg.start, seg.end));
    const yBot = yFor(Math.min(seg.start, seg.end));
    const barH = Math.max(3, yBot - yTop);
    const fill = seg.isTotal ? colors.primary : seg.delta >= 0 ? posColor : negColor;
    const labelText = seg.isTotal
      ? fmtNum(seg.delta, spec.unit)
      : `${seg.delta >= 0 ? '+' : ''}${fmtNum(seg.delta, spec.unit)}`;

    bars.push(
      `<rect x="${x.toFixed(1)}" y="${yTop.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3" fill="${fill}"/>` +
        `<text x="${cx.toFixed(1)}" y="${(yTop - 6).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="600" fill="${colors.text}">${esc(labelText)}</text>` +
        `<text x="${cx.toFixed(1)}" y="${(topPad + plotH + 20).toFixed(1)}" text-anchor="middle" font-size="12" fill="${colors.text}">${esc(spec.labels[idx]!)}</text>`,
    );

    if (idx < count - 1) {
      const nextCx = leftPad + stepW * (idx + 1.5);
      const nextX = nextCx - barW / 2;
      const connY = yFor(seg.end);
      bars.push(
        `<line x1="${(x + barW).toFixed(1)}" y1="${connY.toFixed(1)}" x2="${nextX.toFixed(1)}" y2="${connY.toFixed(1)}" stroke="${colors.muted}" stroke-width="1" stroke-dasharray="3 3"/>`,
      );
    }
  });

  const titleEl = spec.title
    ? `<text x="${leftPad}" y="22" font-size="14" font-weight="700" fill="${colors.text}">${esc(spec.title)}</text>`
    : '';

  return titleEl + gridLines.join('') + bars.join('');
}

function renderGanttChart(
  spec: PptChartSpec,
  w: number,
  h: number,
  palette: string[],
  colors: { text: string; muted: string; grid: string; track: string },
): string {
  const tasks =
    spec.tasks && spec.tasks.length > 0
      ? spec.tasks
      : (spec.series ?? []).map((s, idx) => ({
          label: s.name,
          start: s.values[0] ?? idx,
          end: s.values[1] ?? (s.values[0] ?? idx) + 1,
          milestone: false,
        }));

  const estimateLabelW = (s: string): number => {
    let px = 0;
    for (const ch of s) {
      px += /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/u.test(ch) ? 12 : 6.5;
    }
    return px;
  };
  const fitLabel = (s: string, maxPx: number): string => {
    if (estimateLabelW(s) <= maxPx) return s;
    let acc = 0;
    let out = '';
    for (const ch of s) {
      const cw = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/u.test(ch) ? 12 : 6.5;
      if (acc + cw + 12 > maxPx) break;
      out += ch;
      acc += cw;
    }
    return `${out}…`;
  };

  const maxTaskLabelW = Math.max(0, ...tasks.map((t) => estimateLabelW(t.label)));
  const topPad = spec.title ? 42 : 20;
  const headerH = 26;
  const leftPad = Math.max(
    148,
    Math.min(Math.round(w * 0.36), Math.min(280, Math.ceil(maxTaskLabelW + 28))),
  );
  const rightPad = 24;
  const bottomPad = 16;
  const plotW = w - leftPad - rightPad;
  const plotH = h - topPad - headerH - bottomPad;

  const colCount = Math.max(1, spec.labels.length);
  const colW = plotW / colCount;

  const minStart = tasks.length > 0 ? Math.min(...tasks.map((t) => t.start)) : 0;
  const maxEnd = tasks.length > 0 ? Math.max(...tasks.map((t) => t.end)) : colCount;
  let domainMin: number;
  let domainMax: number;
  if (minStart < 1 && maxEnd <= colCount) {
    domainMin = 0;
    domainMax = colCount;
  } else if (minStart >= 1 && maxEnd <= colCount) {
    domainMin = 1;
    domainMax = Math.max(colCount, maxEnd);
  } else {
    domainMin = minStart < maxEnd * 0.1 ? 0 : minStart;
    domainMax = maxEnd;
  }
  const domainSpan = Math.max(1e-6, domainMax - domainMin);
  const toCol = (v: number) => ((v - domainMin) / domainSpan) * colCount;

  const titleEl = spec.title
    ? `<text x="16" y="24" font-size="14" font-weight="700" fill="${colors.text}">${esc(spec.title)}</text>`
    : '';

  const colHeaders = spec.labels
    .map((lbl, idx) => {
      const x = leftPad + idx * colW;
      return (
        `<line x1="${x.toFixed(1)}" y1="${topPad}" x2="${x.toFixed(1)}" y2="${h - bottomPad}" stroke="${colors.grid}" stroke-width="1"/>` +
        `<text x="${(x + colW / 2).toFixed(1)}" y="${topPad + 16}" text-anchor="middle" font-size="11" font-weight="600" fill="${colors.muted}">${esc(lbl)}</text>`
      );
    })
    .join('');

  const rowH = plotH / Math.max(1, tasks.length);
  const barH = Math.min(22, Math.max(12, rowH * 0.54));

  const rows = tasks
    .map((task, idx) => {
      const cy = topPad + headerH + rowH * (idx + 0.5);
      const y = cy - barH / 2;
      const startClamp = Math.max(0, Math.min(colCount - 0.15, toCol(task.start)));
      const endClamp = Math.max(startClamp + 0.18, Math.min(colCount, toCol(task.end)));
      const bx = leftPad + startClamp * colW;
      const bw = Math.max(14, (endClamp - startClamp) * colW);
      const color = palette[idx % palette.length]!;
      const barEl = task.milestone
        ? `<polygon points="${bx.toFixed(1)},${(cy - 8).toFixed(1)} ${(bx + 8).toFixed(1)},${cy.toFixed(1)} ${bx.toFixed(1)},${(cy + 8).toFixed(1)} ${(bx - 8).toFixed(1)},${cy.toFixed(1)}" fill="${color}"/>`
        : `<rect x="${bx.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${barH.toFixed(1)}" rx="4" fill="${color}"/>`;
      const labelText = fitLabel(task.label, leftPad - 24);

      return (
        `<line x1="16" y1="${(topPad + headerH + rowH * idx).toFixed(1)}" x2="${w - rightPad}" y2="${(topPad + headerH + rowH * idx).toFixed(1)}" stroke="${colors.grid}" stroke-width="1"/>` +
        `<text x="16" y="${(cy + 4).toFixed(1)}" font-size="12" fill="${colors.text}">${esc(labelText)}</text>` +
        `<rect x="${leftPad}" y="${y.toFixed(1)}" width="${plotW.toFixed(1)}" height="${barH.toFixed(1)}" rx="4" fill="${colors.track}" fill-opacity="0.45"/>` +
        barEl
      );
    })
    .join('');

  return titleEl + colHeaders + rows;
}

function renderFunnelChart(
  spec: PptChartSpec,
  w: number,
  h: number,
  palette: string[],
  colors: { text: string; muted: string },
): string {
  const topPad = spec.title ? 40 : 16;
  const bottomPad = 16;
  const availH = h - topPad - bottomPad;
  const series = spec.series![0]!;
  const values = spec.labels.map((_, i) => Math.max(0, series.values[i] ?? 0));
  const maxVal = Math.max(1, ...values);

  const count = spec.labels.length;
  const stepH = availH / Math.max(1, count);
  const boxH = Math.max(22, stepH - 8);
  const funnelMaxW = w * 0.56;
  const cx = w * 0.42;

  const titleEl = spec.title
    ? `<text x="16" y="24" font-size="14" font-weight="700" fill="${colors.text}">${esc(spec.title)}</text>`
    : '';

  const steps = spec.labels.map((label, idx) => {
    const val = values[idx]!;
    const nextVal = values[idx + 1] ?? val * 0.72;
    const topW = Math.max(48, (val / maxVal) * funnelMaxW);
    const botW =
      idx === count - 1
        ? Math.max(36, topW * 0.82)
        : Math.max(40, (nextVal / maxVal) * funnelMaxW);
    const y1 = topPad + idx * stepH;
    const y2 = y1 + boxH;
    const color = palette[idx % palette.length]!;
    const pts = [
      `${(cx - topW / 2).toFixed(1)},${y1.toFixed(1)}`,
      `${(cx + topW / 2).toFixed(1)},${y1.toFixed(1)}`,
      `${(cx + botW / 2).toFixed(1)},${y2.toFixed(1)}`,
      `${(cx - botW / 2).toFixed(1)},${y2.toFixed(1)}`,
    ].join(' ');
    const conv = idx === 0 ? '100%' : `${((val / values[0]!) * 100).toFixed(1)}%`;
    const midY = (y1 + y2) / 2 + 4;
    return (
      `<polygon points="${pts}" fill="${color}"/>` +
      `<text x="${cx.toFixed(1)}" y="${midY.toFixed(1)}" text-anchor="middle" font-size="12" font-weight="600" fill="#ffffff">${esc(fmtNum(val, spec.unit))}</text>` +
      `<text x="${(cx + funnelMaxW / 2 + 18).toFixed(1)}" y="${midY.toFixed(1)}" font-size="12" fill="${colors.text}">${esc(label)} · ${conv}</text>`
    );
  });

  return titleEl + steps.join('');
}

function renderRadarChart(
  spec: PptChartSpec,
  w: number,
  h: number,
  palette: string[],
  colors: { text: string; muted: string; grid: string },
): string {
  const seriesList = spec.series ?? [];
  const hasLegend = seriesList.length > 1;
  const topPad = (spec.title ? 30 : 12) + (hasLegend ? 20 : 0);
  const availH = h - topPad - 24;
  const rMax = Math.min(availH * 0.42, w * 0.32);
  const cx = w / 2;
  const cy = topPad + availH / 2 + 6;
  const axes = spec.labels.length;
  const allVals = seriesList.flatMap((s) => s.values);
  const maxVal = niceMax(Math.max(1, ...allVals));

  const rings: string[] = [];
  for (let ring = 1; ring <= 4; ring++) {
    const r = (rMax * ring) / 4;
    const pts = Array.from({ length: axes }, (_, i) => {
      const p = polarToCartesian(cx, cy, r, (i * 360) / axes);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    }).join(' ');
    rings.push(`<polygon points="${pts}" fill="none" stroke="${colors.grid}" stroke-width="1"/>`);
  }

  const axisEls = spec.labels
    .map((label, i) => {
      const angle = (i * 360) / axes;
      const pEnd = polarToCartesian(cx, cy, rMax, angle);
      const pLbl = polarToCartesian(cx, cy, rMax + 18, angle);
      const anchor =
        Math.abs(pLbl.x - cx) < 10 ? 'middle' : pLbl.x > cx ? 'start' : 'end';
      return (
        `<line x1="${cx.toFixed(1)}" y1="${cy.toFixed(1)}" x2="${pEnd.x.toFixed(1)}" y2="${pEnd.y.toFixed(1)}" stroke="${colors.grid}" stroke-width="1"/>` +
        `<text x="${pLbl.x.toFixed(1)}" y="${(pLbl.y + 4).toFixed(1)}" text-anchor="${anchor}" font-size="11" fill="${colors.text}">${esc(label)}</text>`
      );
    })
    .join('');

  const polygons = seriesList
    .map((s, sIdx) => {
      const color = palette[sIdx % palette.length]!;
      const pts = spec.labels
        .map((_, i) => {
          const val = Math.max(0, s.values[i] ?? 0);
          const r = (val / maxVal) * rMax;
          const p = polarToCartesian(cx, cy, r, (i * 360) / axes);
          return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
        })
        .join(' ');
      return `<polygon points="${pts}" fill="${color}" fill-opacity="0.22" stroke="${color}" stroke-width="2"/>`;
    })
    .join('');

  const titleEl = spec.title
    ? `<text x="16" y="22" font-size="14" font-weight="700" fill="${colors.text}">${esc(spec.title)}</text>`
    : '';
  const legendEl = hasLegend
    ? renderLegend(
        seriesList.map((s) => s.name),
        palette,
        colors.muted,
        16,
        spec.title ? 42 : 20,
      )
    : '';

  return titleEl + legendEl + rings.join('') + axisEls + polygons;
}

export function renderSvgChart(specInput: PptChartSpec, styleId?: string): string {
  const spec = pptChartSpecSchema.parse(specInput);
  const style = resolveStyleSpec(styleId);
  const defaultW = spec.type === 'gantt' ? 960 : 560;
  const defaultH =
    spec.type === 'gantt'
      ? Math.max(320, Math.min(460, 76 + (spec.tasks?.length ?? spec.series?.length ?? 4) * 26))
      : 320;
  const w = spec.width ?? defaultW;
  const h = spec.height ?? defaultH;
  const palette = style.colors.chartPalette?.length ? style.colors.chartPalette : DEFAULT_PALETTE;
  const gridColor = style.isDark ? '#2E3440' : '#E2E8F0';
  const trackColor = style.isDark ? '#252A34' : '#F1F5F9';

  let body: string;
  switch (spec.type) {
    case 'bar':
      body = renderBarChart(spec, w, h, palette, {
        text: style.colors.text,
        muted: style.colors.muted,
        grid: gridColor,
      });
      break;
    case 'horizontal-bar':
      body = renderHorizontalBarChart(spec, w, h, palette, {
        text: style.colors.text,
        muted: style.colors.muted,
        grid: gridColor,
        track: trackColor,
      });
      break;
    case 'stacked-bar':
      body = renderStackedBarChart(spec, w, h, palette, {
        text: style.colors.text,
        muted: style.colors.muted,
        grid: gridColor,
      });
      break;
    case 'line':
      body = renderLineChart(spec, w, h, palette, {
        text: style.colors.text,
        muted: style.colors.muted,
        grid: gridColor,
        bg: style.colors.surface ?? style.colors.background,
      });
      break;
    case 'donut':
      body = renderDonutChart(spec, w, h, palette, {
        text: style.colors.text,
        muted: style.colors.muted,
      });
      break;
    case 'waterfall':
      body = renderWaterfallChart(spec, w, h, palette, {
        text: style.colors.text,
        muted: style.colors.muted,
        grid: gridColor,
        primary: style.colors.primary,
      });
      break;
    case 'gantt':
      body = renderGanttChart(spec, w, h, palette, {
        text: style.colors.text,
        muted: style.colors.muted,
        grid: gridColor,
        track: trackColor,
      });
      break;
    case 'funnel':
      body = renderFunnelChart(spec, w, h, palette, {
        text: style.colors.text,
        muted: style.colors.muted,
      });
      break;
    case 'radar':
      body = renderRadarChart(spec, w, h, palette, {
        text: style.colors.text,
        muted: style.colors.muted,
        grid: gridColor,
      });
      break;
  }

  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Noto Sans CJK SC, Noto Sans SC, Microsoft YaHei, sans-serif" style="display:block;max-width:100%;max-height:100%;width:auto;height:auto;margin:0 auto;" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
}
