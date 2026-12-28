import { FONT_FAMILY, type DeckPlan, type TableData } from '../types.js';

type Slide = DeckPlan['slides'][number];
const esc = (value: unknown) =>
  typeof value === 'string'
    ? value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
    : '';
const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(esc) : []);
const number = (i: number) => String(i).padStart(2, '0');

// Editable flat shapes form a folded-paper motif. No external assets or CSS effects.
function folds(): string {
  return Array.from({ length: 9 }, (_, i) => {
    const color = [
      '#284678',
      '#305797',
      '#3766B6',
      '#4377DA',
      '#5089FA',
      '#77A4FF',
      '#9BBFFF',
      '#BBD4FF',
      '#CDF05B',
    ][i];
    return `<div data-ppt-bg="true" style="position:absolute;left:${706 + i * 57}px;top:${496 - i * 51}px;width:57px;height:${166 + i * 51}px;background:${color}"></div>`;
  }).join('');
}

function body(slide: Slide): string {
  const c = slide.content;
  const title = esc(c.title || slide.claim);
  switch (slide.layoutId) {
    case 'cover': {
      // Fit short CJK report names on one line without entering the folded motif.
      const units = Array.from(String(c.title), (char) =>
        char.codePointAt(0)! > 255 ? 1 : 0.62,
      ).reduce<number>((sum, n) => sum + n, 0);
      const size = units > 9.5 && units <= 12 ? Math.floor(596 / units) : 62;
      return `${folds()}<div class="cover-copy"><h1 style="font-size:${size}px">${title}</h1><p>${esc(c.subtitle)}</p></div><div class="meta">${esc(c.meta)}</div>`;
    }
    case 'section':
      return `<div class="chapter">${esc(c.number)}</div><div class="divider"><h1>${title}</h1><p>${esc(c.subtitle)}</p></div>`;
    case 'agenda':
      return `<div class="index"><h2>${title}</h2><div>${list(c.items)
        .map(
          (item, i) =>
            `<div class="line"><div class="key">${number(i + 1)}</div><div>${item}</div></div>`,
        )
        .join('')}</div></div>`;
    case 'table': {
      const table = c.table as TableData;
      return `<h2>${title}</h2><table class="data-table"><thead><tr>${table.headers.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${table.rows
        .map((row) => `<tr>${row.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table><div class="caption">${esc(c.caption)}</div>`;
    }
    case 'three-col': {
      const labels = list(c.columnTitles);
      const columns = list(c.columns);
      // Only draw bars for homogeneous, non-negative values. Fall back to
      // exact text when units differ or a label/value pair is missing.
      if (
        c.variant === 'bars' &&
        labels.length === columns.length &&
        columns.length <= 5 &&
        columns.every(
          (v) => /^\d+(?:\.\d+)?%?$/u.test(v) && v.endsWith('%') === columns[0]?.endsWith('%'),
        )
      ) {
        const values = columns.map((v) => Number.parseFloat(v));
        const max = Math.max(...values);
        if (Number.isFinite(max) && max > 0) {
          return `<h2>${title}</h2><div class="bars">${values
            .map(
              (value, i) =>
                `<div class="bar"><div>${labels[i]}</div><div><div style="height:32px;width:${100 * (value / max)}%;background:${value === max ? '#2857B5' : '#91B5EF'}"></div></div><div class="amount">${columns[i]}</div></div>`,
            )
            .join('')}</div><div class="caption">${esc(c.caption)}</div>`;
        }
      }
      const variant = c.variant === 'rows' ? 'rows' : c.variant === 'lead' ? 'lead' : 'columns';
      return `<h2>${title}</h2><div class="${variant}">${columns
        .map(
          (v, i) =>
            `<div class="entry"><div class="label">${labels[i] || number(i + 1)}</div><div>${v
              .split('\n')
              .map((line) => `<p>${line}</p>`)
              .join('')}</div></div>`,
        )
        .join('')}</div>`;
    }
    case 'conclusion': {
      const dense = list(c.points).join('').length > 78 || list(c.actions).join('').length > 96;
      return `<h2>${title}</h2><div class="decisions"${dense ? ' data-dense' : ''}><div>${list(
        c.points,
      )
        .map((p) => `<p>${p}</p>`)
        .join('')}</div><div>${list(c.actions)
        .map(
          (v, i) =>
            `<div class="line"><div class="key">${number(i + 1)}</div><div>${v}</div></div>`,
        )
        .join('')}</div></div>`;
    }
  }
}

const css = `
*{box-sizing:border-box;margin:0}
body{background:#dce2ed;font-family: ${FONT_FAMILY};color:#102344}
.slide{width:1280px;height:720px;overflow:hidden;position:relative;background:#FFFFFF;padding:48px 72px 0;margin:0 auto 24px}
header,footer{display:flex;justify-content:space-between;align-items:center;font-size:16px;line-height:24px}
header{color:#2857B5;font-weight:700}
footer{position:absolute;left:72px;bottom:35px;width:1136px;color:#566783;border-top:1px solid #C5D0E0;padding-top:13px}
.slide-body{height:530px;margin-top:33px}
h1{font-size:62px;line-height:1.25}h2{font-size:40px;line-height:1.3;margin-bottom:46px}
p{font-size:23px;line-height:1.6;margin-top:15px}
[data-layout=cover],[data-layout=conclusion]{background:#102344;color:white}
[data-layout=cover] header,[data-layout=conclusion] header{color:#CDF05B}
.cover-copy{width:608px;padding-top:112px}.cover-copy p,.divider p{font-size:25px;margin-top:32px}
.cover-copy p,.meta,[data-layout=conclusion] footer{color:#C5D4EF}.meta{position:absolute;left:72px;bottom:58px;font-size:17px}
[data-layout=section]{background:#E8F0FE}.chapter{font-size:218px;color:#2857B5;font-weight:bold;line-height:1.1}
.divider{padding-top:35px;border-top:2px solid #2857B5}.divider h1{font-size:52px}
.index,.decisions{display:grid;grid-template-columns:370px 1fr;gap:65px;padding-top:48px}
.line{display:grid;grid-template-columns:84px 1fr;gap:12px;border-top:1px solid #A3B5D1;padding:19px 0;font-size:25px;line-height:1.4}
.key,.label{font-weight:bold;color:#2857B5}
.columns{display:grid;grid-template-columns:repeat(3,1fr);gap:44px;padding-top:35px}
.entry{border-top:2px solid #2857B5;padding:22px 0}.label{font-size:27px;line-height:1.3}
.rows .entry{display:grid;grid-template-columns:300px 1fr;gap:36px;border-color:#C5D0E0}
.rows p{margin-top:0}.lead{display:grid;grid-template-columns:510px 1fr;column-gap:66px}
.lead .entry:first-child{grid-row:span 4}.lead .entry:first-child .label{font-size:88px}
.bar{display:grid;grid-template-columns:210px 1fr 160px;gap:18px;align-items:center;font-size:24px;height:72px;border-bottom:1px solid #CAD5E5}
.amount{text-align:right;font-weight:bold;color:#2857B5}
table{border-collapse:collapse;width:100%;font-size:21px;line-height:1.4}
td,th{padding:15px 18px;text-align:right;border-bottom:1px solid #CAD5E5}
td:first-child,th:first-child{text-align:left}th{background:#E8F0FE;color:#163871}
td:last-child{font-weight:700;color:#2857B5}.caption{font-size:16px;color:#566783;margin-top:19px}
.decisions{grid-template-columns:480px 1fr;padding-top:12px}.decisions p{font-size:30px;margin:0 0 22px}
.decisions[data-dense]{grid-template-columns:1fr 1fr;gap:48px;padding-top:0}
.decisions[data-dense] p,.decisions[data-dense] .line{font-size:22px;line-height:1.45;margin-bottom:12px}
.decisions[data-dense] .line{grid-template-columns:48px 1fr;padding:12px 0}
.cover-copy h1{text-wrap:balance}
.decisions .key{color:#CDF05B}.decisions .line{font-size:22px}
`;

export function renderQuarterlyReview(plan: DeckPlan): string {
  const title = esc(plan.meta.title);
  const pages = plan.slides.map((slide, i) => {
    const cover = slide.layoutId === 'cover';
    return `<section class="slide" data-layout="${slide.layoutId}" data-cover-variant="ledger" data-slide-id="${esc(slide.id)}">
      <header><div>${esc(slide.content.kicker || (cover ? plan.meta.audience : plan.meta.title))}</div><div>${esc(slide.content.period)}</div></header>
      <main class="slide-body">${body(slide)}</main>
      ${cover ? '' : `<footer><div>${esc(slide.content.source || plan.meta.audience)}</div><div>${number(i + 1)} / ${number(plan.slides.length)}</div></footer>`}
    </section>`;
  });
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${title}</title><style>${css}</style></head><body data-ppt-style="quarterly-review">${pages.join('\n')}</body></html>`;
}
