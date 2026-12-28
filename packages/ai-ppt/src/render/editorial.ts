import { isCachedImageUrl } from '../export/inline-media-images.js';
import { FONT_FAMILY, type DeckPlan, type StyleSpec, type TableData } from '../types.js';

type Slide = DeckPlan['slides'][number];
function escape(value: unknown): string {
  return typeof value === 'string'
    ? value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
    : '';
}
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.map(escape) : []);
const paragraphs = (items: string[]) => items.map((item) => `<p>${item}</p>`).join('');

function picture(slide: Slide): string {
  const { image, alt } = slide.content;
  if (!image) return '';
  // Only the same-origin cache can supply a picture. Never resolve user paths or remote URLs.
  if (!isCachedImageUrl(image)) {
    throw new Error(`Invalid cached image on slide ${slide.id}`);
  }
  return `<img src="${escape(image)}" alt="${escape(alt)}">`;
}

function tableHtml(data: TableData): string {
  return `<table class="data-table"><thead><tr>${data.headers.map((cell) => `<th>${escape(cell)}</th>`).join('')}</tr></thead><tbody>${data.rows.map((row) => `<tr>${row.map((cell) => `<td>${escape(cell)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
}

// Only compare homogeneous percentages. Other values keep their original table.
function rateChart(data: TableData): string {
  const rates = data.rows.map((row) => row.at(-1));
  if (
    ![4, 5].includes(data.headers.length) ||
    data.rows.length > 5 ||
    [data.headers, ...data.rows].some((row) => row.some((cell) => cell.length > 14)) ||
    !rates.length ||
    data.rows.some((row) => row.length !== data.headers.length) ||
    !rates.every((rate) => rate && /^\d+(?:\.\d+)?%$/u.test(rate) && parseFloat(rate) <= 100)
  )
    return tableHtml(data);
  const values = rates.map((rate) => parseFloat(rate!));
  const peak = Math.max(...values);
  const bars = values
    .map(
      (value) =>
        `<div><span class="rate-bar ${value === peak ? 'peak' : ''}" style="width:${(value * 390) / (peak || 1)}px"></span></div>`,
    )
    .join('');
  return `<div class="rates">${tableHtml(data)}<div class="bars">${bars}</div></div>`;
}

function entries(labels: string[], items: string[]): string {
  return items
    .map(
      (text, i) =>
        `<div class="entry"><h3>${labels[i] || String(i + 1).padStart(2, '0')}</h3><p>${text}</p></div>`,
    )
    .join('');
}

function content(slide: Slide, launch: boolean): string {
  const c = slide.content;
  const img = picture(slide);
  const title = escape(c.title || slide.claim);
  const subtitle = escape(c.subtitle);
  const sub = subtitle ? `<p>${subtitle}</p>` : '';
  const label = escape(c.kicker);
  const kicker = label ? `<div class="kicker">${label}</div>` : '';
  const columns = strings(c.columns);
  const labels = strings(c.columnTitles);
  const heading = `<h2>${title}</h2>`;
  switch (slide.layoutId) {
    case 'cover':
      return `<div class="cover ${img ? 'illustrated' : ''}">${img}<div class="covertext">${kicker}<h1>${title}</h1>${sub}</div><div class="meta">${escape(c.meta)}</div></div>`;
    case 'table': {
      const table = c.table as TableData;
      const specs = c.variant === 'specs' && table.headers.length === 2;
      const compareRates =
        c.variant === 'rates' ||
        (!launch &&
          !c.variant &&
          table.headers.at(-1)?.endsWith('率') &&
          table.rows.length >= 2 &&
          table.rows.every((row) => !/(合计|总计|平均)/u.test(row[0] ?? '')));
      return `<div class="exhibit ${specs ? 'specs' : ''}"><div>${heading}${sub}</div><div>${compareRates ? rateChart(table) : tableHtml(table)}<div class="caption">${escape(c.caption)}</div></div></div>`;
    }
    case 'section':
      return `<div class="chapter"><div class="index">${escape(c.number)}</div><div>${heading}${sub}</div></div>`;
    case 'agenda':
      return `<div class="agenda">${heading}<div>${entries([], strings(c.items))}</div></div>`;
    case 'conclusion': {
      const denseEnd = strings(c.points).concat(strings(c.actions)).join('').length > 105;
      return `<div class="closing ${denseEnd ? 'compact ' : ''}${img ? 'illustrated' : ''}">${img}<div class="endtext">${kicker}${heading}${paragraphs(strings(c.points))}${paragraphs(strings(c.actions))}</div></div>`;
    }
    case 'three-col': {
      if (img) {
        const variant =
          launch && c.variant === 'scene'
            ? c.tone === 'dark'
              ? 'scene dark'
              : 'scene'
            : c.variant === 'reverse'
              ? 'reverse'
              : 'portrait';
        return `<div class="photo ${variant}">${img}<div class="copy">${kicker}${heading}${columns.map((text, i) => `${labels[i] ? `<h3>${labels[i]}</h3>` : ''}<p>${text}</p>`).join('')}</div></div>`;
      }
      if (c.variant === 'figure' && typeof c.figure === 'string') {
        return `<div class="finding">${heading}<div class="analysis"><div><div class="value">${escape(c.figure)}</div>${sub}</div><div class="argument">${entries(labels, columns)}</div></div></div>`;
      }
      return `<div class="list">${heading}${sub}<div class="items">${entries(labels, columns)}</div></div>`;
    }
  }
}

function css(style: StyleSpec): string {
  const { colors: c } = style;
  return `
*{box-sizing:border-box;margin:0}
body{background:#DEDEDE;font-family: ${FONT_FAMILY};color:${c.text}}
.slide{width:1280px;height:720px;overflow:hidden;position:relative;background:${c.background};margin:0 auto 20px}
.slide-body{height:100%;position:relative}
h1,h2,h3{font-weight:700;line-height:1.22;overflow-wrap:anywhere}
h1{font-size:64px}h2{font-size:44px}h3{font-size:24px}
p{font-size:24px;line-height:1.58;margin-top:22px}
img{display:block;position:absolute;object-fit:cover;right:0;top:0;height:720px;width:616px}
.kicker,.meta{font-size:18px;line-height:1.5}
.kicker{margin-bottom:44px;color:${c.primary}}
.meta{position:absolute;bottom:60px;left:72px}
.cover,.closing,.photo{height:720px;position:relative;display:flex;align-items:center;padding:0 72px}
.covertext,.endtext,.copy{width:940px;position:relative}
.illustrated .covertext,.illustrated .endtext,.copy{width:526px}
.covertext p{font-size:28px}
.illustrated .covertext h1{font-size:60px}
.photo h2,.closing h2{font-size:48px}
.copy h3{margin-top:30px}.copy h3+p{margin-top:8px}
.reverse img{right:auto;left:0;width:608px}
.reverse .copy{margin-left:616px;width:520px}
.exhibit,.finding,.list,.agenda{position:absolute;left:72px;top:77px;width:1136px;height:544px}
.exhibit>div>p,.list>p{margin-top:14px;color:${c.muted}}
table{width:100%;border-collapse:collapse;margin-top:40px;font-size:22px;line-height:1.4}
td,th{padding:16px;text-align:right;border-bottom:1px solid ${c.border}}
th{background:${c.tableHeader};color:${c.text}}
td:first-child,th:first-child{text-align:left}
td:last-child{font-weight:bold;color:${c.primary}}
.rates{display:grid;grid-template-columns:706px 1fr;gap:36px;margin-top:42px}
.rates table{margin-top:0}
.rates td,.rates th{height:76px;padding:8px}
.bars{padding-top:76px}
.bars div{height:76px;display:flex;align-items:center}
.rate-bar{display:block;height:26px;background:${c.secondary}}
.rate-bar.peak{background:${c.accent}}
.caption{font-size:17px;line-height:1.5;color:${c.muted};margin-top:20px}
.specs,.agenda{display:grid;grid-template-columns:404px 1fr;gap:58px;align-items:center}
.specs table{margin-top:0}.specs th,.specs td{text-align:left}
.specs td:first-child{width:33%}
.entry{padding:24px 0;border-top:1px solid ${c.border};display:grid;grid-template-columns:264px 1fr;gap:20px}
.entry h3{color:${c.primary};line-height:1.58}.entry p{margin:0}
.items{margin-top:48px}
.agenda .entry{grid-template-columns:66px 1fr}
.analysis{margin-top:74px;display:grid;grid-template-columns:490px 1fr;gap:64px;align-items:start}
.value{font-size:120px;font-weight:bold;color:${c.primary};line-height:1.16}
.analysis .entry{display:block}.analysis .entry p{margin-top:6px}
.chapter{height:720px;display:flex;align-items:center;padding:0 72px;gap:72px}
.index{font-size:120px;line-height:1.22}.chapter h2{font-size:60px}
footer{position:absolute;bottom:32px;left:72px;width:1136px;display:flex;justify-content:space-between;align-items:end;font-size:14px;color:${c.muted};line-height:1.45}
footer div:first-child{max-width:1020px}
[data-photo] footer{width:514px}
[data-reverse] footer{left:688px}
.study .cover,.study .closing,.study .chapter{background:#123E37;color:#FAF8F0}
.study .cover img{width:632px}.study .cover .kicker,.study .closing .kicker,.study .index{color:#DBE99A}
.study .covertext{padding-bottom:56px}.study .covertext h1{line-height:1.36}
.study .meta{color:#CCD8CF}
.study .photo .kicker{color:#9C472C;margin-bottom:32px}
.study .analysis .value{color:#A34425}
.study .exhibit td:last-child{color:#933D24}
.launch .cover,.launch .closing,.launch .chapter{background:#201F1D;color:#FAF7F1}
.launch .cover img,.launch .closing img,.launch .scene img{width:100%}
.launch .cover.illustrated{color:#241F19}
.launch .covertext h1{font-size:82px;line-height:1.1}
.launch .illustrated .covertext{width:390px}
.launch .covertext p{font-size:30px}
.launch .kicker{color:#B33912;margin-bottom:24px}
.launch .scene{display:block;padding-top:60px}
.launch .scene .copy{width:820px}
.launch .scene h2{font-size:48px}.launch .scene.dark{color:#FFF8EE}.launch .scene.dark .copy{width:100%;text-align:center}.launch .scene.dark p{margin-top:10px;font-size:22px}
.launch .photo:not(.scene) img{width:706px;object-position:62% center}
.launch .photo:not(.scene) .copy{width:450px}
.launch .reverse .copy{margin-left:698px;width:438px}
.launch .photo:not(.scene) h2{font-size:52px}
.launch .chapter{background:#BD3813;color:#FFF7ED;display:block;padding:80px 88px}
.launch .chapter h2{font-size:72px}
.launch .chapter p{font-size:30px}
.launch .index{font-weight:bold;font-size:160px;margin-bottom:70px}
.launch .closing .endtext{width:500px}
.launch .closing h2{font-size:64px}
.launch .closing .kicker,.launch .cover:not(.illustrated) .kicker{color:#FFA380}
.study .compact.illustrated img{width:472px}
.study .compact.illustrated .endtext{width:672px}
.study .compact.illustrated p{text-wrap:balance}
.closing.compact .endtext h2{font-size:40px}
.closing.compact .endtext p{font-size:21px;line-height:1.42;margin-top:14px}
.photo .copy h2,.endtext h2,.covertext h1,.photo .copy p{text-wrap:balance}
.exhibit:has(tbody tr:nth-child(6)) :is(td,th){padding:10px 14px}
.launch [data-photo] footer{width:444px}
.launch [data-reverse] footer{left:770px}
`;
}

export function renderEditorial(plan: DeckPlan, style: StyleSpec): string {
  const launch = style.id === 'object-launch';
  const slides = plan.slides.map((slide, i) => {
    const c = slide.content;
    const photo = slide.layoutId === 'three-col' && c.image;
    const showFooter =
      !['cover', 'section', 'conclusion'].includes(slide.layoutId) && (!launch || c.source);
    return `<section class="slide" data-layout="${slide.layoutId}" data-cover-variant="${style.coverVariant}" data-slide-id="${escape(slide.id)}"${photo ? ' data-photo' : ''}${photo && c.variant === 'reverse' ? ' data-reverse' : ''}><main class="slide-body">${content(slide, launch)}</main>${showFooter ? `<footer><div>${escape(c.source)}</div><div>${String(i + 1).padStart(2, '0')}</div></footer>` : ''}</section>`;
  });
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${escape(plan.meta.title)}</title><style>${css(style)}</style></head><body class="${launch ? 'launch' : 'study'}" data-ppt-style="${style.id}">${slides.join('\n')}</body></html>`;
}
