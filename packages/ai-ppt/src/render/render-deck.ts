import { renderEditorial } from './editorial.js';
import { renderQuarterlyReview } from './quarterly-review.js';
import { defaultStyleSpec, layoutCatalog } from '../data/load-data.js';
import { resolveStyleSpec } from '../data/themes.js';
import {
  deckPlanSchema,
  type DeckPlan,
  type StyleSpec,
  type TableData,
  FONT_FAMILY,
} from '../types.js';

export { defaultStyleSpec, layoutCatalog };

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function asString(value: unknown, key: string): string {
  if (typeof value === 'string') return value;
  throw new Error(`Expected string for content.${key}`);
}

function asStringArray(value: unknown, key: string): string[] {
  if (Array.isArray(value) && value.every((item) => typeof item === 'string')) {
    return value;
  }
  throw new Error(`Expected string[] for content.${key}`);
}

// 版式里的副标题、页脚、行动项等是可选内容；模型省略时按空值渲染，
// 而不是让一份通过 schema 校验的 deck plan 在渲染阶段直接抛错。
function optionalString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function optionalStringArray(value: unknown): string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string') ? value : [];
}

function asTable(value: unknown, key: string): TableData {
  if (
    value &&
    typeof value === 'object' &&
    'headers' in value &&
    'rows' in value &&
    Array.isArray((value as TableData).headers) &&
    Array.isArray((value as TableData).rows)
  ) {
    return value as TableData;
  }
  throw new Error(`Expected table for content.${key}`);
}

function buildTableHtml(table: TableData, style: StyleSpec): string {
  const headerCells = table.headers
    .map((h) => `<th style="background:${style.colors.tableHeader}">${escapeHtml(h)}</th>`)
    .join('');
  const bodyRows = table.rows
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`,
    )
    .join('');
  return `<table class="data-table">
    <thead><tr>${headerCells}</tr></thead>
    <tbody>${bodyRows}</tbody>
  </table>`;
}

function renderCoverSlide(
  c: Record<string, unknown>,
  plan: DeckPlan,
  style: StyleSpec,
): string {
  const title = asString(c.title, 'title');
  const subtitle = optionalString(c.subtitle);
  const meta = optionalString(c.meta) || plan.meta.audience;
  const variant = style.coverVariant ?? 'default';

  switch (variant) {
    case 'memo': {
      const kicker = optionalString(c.kicker) || 'INVESTMENT & EXECUTIVE MEMO';
      const metricValue = optionalString(c.metricValue) || 'Q4';
      const metricLabel = optionalString(c.metricLabel) || '汇报周期';
      const docCode = optionalString(c.docCode) || 'CONFIDENTIAL';
      return `
        <div class="cover-memo">
          <div class="cover-memo-topbar"></div>
          <div class="cover-memo-head">
            <span class="cover-memo-kicker">${escapeHtml(kicker)}</span>
            <span class="cover-memo-badge">${escapeHtml(docCode)}</span>
          </div>
          <div class="cover-memo-main">
            <div class="cover-memo-left">
              <h1 class="cover-memo-title">${escapeHtml(title)}</h1>
              ${subtitle ? `<p class="cover-memo-sub">${escapeHtml(subtitle)}</p>` : ''}
            </div>
            <div class="cover-memo-card">
              <div class="cover-memo-card-label">${escapeHtml(metricLabel)}</div>
              <div class="cover-memo-card-val">${escapeHtml(metricValue)}</div>
              <div class="cover-memo-card-divider"></div>
              <div class="cover-memo-card-meta">${escapeHtml(meta || '管理层审阅')}</div>
            </div>
          </div>
          <div class="cover-memo-foot">
            <span>${escapeHtml(plan.meta.title)}</span>
            <span>${escapeHtml(meta)}</span>
          </div>
        </div>`;
    }

    case 'strategy': {
      const kicker = optionalString(c.kicker) || 'STRATEGIC ACTION ROADMAP';
      const metricValue = optionalString(c.metricValue) || '90D';
      return `
        <div class="cover-strategy">
          <div class="cover-strategy-top">
            <div class="cover-strategy-kicker">${escapeHtml(kicker)}</div>
            <div class="cover-strategy-metric">${escapeHtml(metricValue)}</div>
          </div>
          <div class="cover-strategy-hero">
            <h1 class="cover-strategy-title">${escapeHtml(title)}</h1>
            ${subtitle ? `<p class="cover-strategy-sub">${escapeHtml(subtitle)}</p>` : ''}
          </div>
          <div class="cover-strategy-track">
            <div class="cover-strategy-line"></div>
            <div class="cover-strategy-nodes">
              <div class="cover-strategy-node">
                <span class="cover-strategy-dot">01</span>
                <span class="cover-strategy-node-label">明确核心目标与边界</span>
              </div>
              <div class="cover-strategy-node">
                <span class="cover-strategy-dot">02</span>
                <span class="cover-strategy-node-label">关键战役与资源配置</span>
              </div>
              <div class="cover-strategy-node">
                <span class="cover-strategy-dot">03</span>
                <span class="cover-strategy-node-label">里程碑验收与闭环</span>
              </div>
            </div>
          </div>
          <div class="cover-strategy-foot">
            <span>${escapeHtml(meta || '战略规划汇报')}</span>
            <span>${escapeHtml(plan.meta.language)}</span>
          </div>
        </div>`;
    }

    case 'ledger': {
      const kicker = optionalString(c.kicker) || 'SECTOR & FINANCIAL MONITOR';
      const metricValue = optionalString(c.metricValue) || '142.0B';
      const metricLabel = optionalString(c.metricLabel) || '核心规模指标';
      return `
        <div class="cover-ledger">
          <div class="cover-ledger-frame">
            <div class="cover-ledger-svg-wrap">
              <svg width="360" height="190" viewBox="0 0 420 220" fill="none" xmlns="http://www.w3.org/2000/svg">
                <line x1="0" y1="180" x2="420" y2="180" stroke="#2E3440" stroke-width="1" />
                <line x1="0" y1="120" x2="420" y2="120" stroke="#2E3440" stroke-width="1" />
                <line x1="0" y1="60" x2="420" y2="60" stroke="#2E3440" stroke-width="1" />
                <polyline points="20,168 100,145 180,152 260,96 340,72 405,34" stroke="#D4AF37" stroke-width="2.5" fill="none" />
                <circle cx="260" cy="96" r="4" fill="#D4AF37" />
                <circle cx="340" cy="72" r="4" fill="#D4AF37" />
                <circle cx="405" cy="34" r="5" fill="#F59E0B" />
              </svg>
            </div>
            <div class="cover-ledger-top">
              <span class="cover-ledger-kicker">${escapeHtml(kicker)}</span>
              <span class="cover-ledger-tag">CONFIDENTIAL</span>
            </div>
            <div class="cover-ledger-body">
              <h1 class="cover-ledger-title">${escapeHtml(title)}</h1>
              ${subtitle ? `<p class="cover-ledger-sub">${escapeHtml(subtitle)}</p>` : ''}
            </div>
            <div class="cover-ledger-foot">
              <div class="cover-ledger-stat">
                <span class="cover-ledger-stat-val">${escapeHtml(metricValue)}</span>
                <span class="cover-ledger-stat-lbl">${escapeHtml(metricLabel)}</span>
              </div>
              <div class="cover-ledger-meta">${escapeHtml(meta || '高管决策专报')}</div>
            </div>
          </div>
        </div>`;
    }

    case 'editorial': {
      const kicker = optionalString(c.kicker) || 'ANNUAL INDUSTRY YEARBOOK';
      const year = optionalString(c.metricValue) || '2026';
      return `
        <div class="cover-editorial">
          <div class="cover-editorial-head">
            <span class="cover-editorial-kicker">${escapeHtml(kicker)}</span>
            <span class="cover-editorial-year">${escapeHtml(year)}</span>
          </div>
          <div class="cover-editorial-body">
            <h1 class="cover-editorial-title">${escapeHtml(title)}</h1>
            ${subtitle ? `<p class="cover-editorial-sub">${escapeHtml(subtitle)}</p>` : ''}
          </div>
          <div class="cover-editorial-index">
            <div class="cover-editorial-item"><span class="cover-editorial-num">01</span><span>核心洞察</span></div>
            <div class="cover-editorial-item"><span class="cover-editorial-num">02</span><span>行业格局</span></div>
            <div class="cover-editorial-item"><span class="cover-editorial-num">03</span><span>关键数据</span></div>
            <div class="cover-editorial-item"><span class="cover-editorial-num">04</span><span>行动建议</span></div>
            <div class="cover-editorial-meta">${escapeHtml(meta || '年度专题报告')}</div>
          </div>
        </div>`;
    }

    case 'data': {
      const kicker = optionalString(c.kicker) || 'QUARTERLY DATA REPORT';
      const metricValue = optionalString(c.metricValue) || 'Q4 2026';
      const metricLabel = optionalString(c.metricLabel) || '统计周期';
      return `
        <div class="cover-data">
          <div class="cover-data-left">
            <svg width="320" height="320" viewBox="0 0 320 320" fill="none" xmlns="http://www.w3.org/2000/svg">
              <circle cx="160" cy="160" r="130" stroke="#DEDBD2" stroke-width="1.5" />
              <circle cx="160" cy="160" r="92" stroke="#8B1E3F" stroke-width="1.5" />
              <circle cx="160" cy="160" r="54" stroke="#DEDBD2" stroke-width="1.5" />
              <circle cx="160" cy="160" r="16" stroke="#8B1E3F" stroke-width="2" />
              <line x1="16" y1="160" x2="304" y2="160" stroke="#DEDBD2" stroke-width="1" />
              <line x1="160" y1="16" x2="160" y2="304" stroke="#DEDBD2" stroke-width="1" />
            </svg>
            <div class="cover-data-left-cap">${escapeHtml(kicker)}</div>
          </div>
          <div class="cover-data-right">
            <div class="cover-data-pill">DATA &amp; INSIGHTS</div>
            <div class="cover-data-title-wrap">
              <h1 class="cover-data-title">${escapeHtml(title)}</h1>
              ${subtitle ? `<p class="cover-data-sub">${escapeHtml(subtitle)}</p>` : ''}
            </div>
            <div class="cover-data-foot">
              <div>
                <div class="cover-data-stat-val">${escapeHtml(metricValue)}</div>
                <div class="cover-data-stat-lbl">${escapeHtml(metricLabel)}</div>
              </div>
              <div class="cover-data-meta">${escapeHtml(meta || '数据分析汇报')}</div>
            </div>
          </div>
        </div>`;
    }

    case 'research': {
      const kicker = optionalString(c.kicker) || 'MARKET & INDUSTRY RESEARCH';
      const metricValue = optionalString(c.metricValue) || '2026';
      return `
        <div class="cover-research">
          <div class="cover-research-top">
            <span class="cover-research-kicker">${escapeHtml(kicker)}</span>
            <span class="cover-research-year">${escapeHtml(metricValue)}</span>
          </div>
          <div class="cover-research-body">
            <div class="cover-research-bar"></div>
            <h1 class="cover-research-title">${escapeHtml(title)}</h1>
            ${subtitle ? `<p class="cover-research-sub">${escapeHtml(subtitle)}</p>` : ''}
          </div>
          <div class="cover-research-foot">
            <div class="cover-research-chips">
              <span class="cover-research-chip-primary">深度调研</span>
              <span class="cover-research-chip-secondary">数据实证</span>
            </div>
            <div class="cover-research-meta">${escapeHtml(meta || '研究报告')}</div>
          </div>
        </div>`;
    }

    case 'default':
    default:
      return `
        <div class="cover-hero">
          <h1 class="cover-title">${escapeHtml(title)}</h1>
          <p class="cover-sub">${escapeHtml(subtitle)}</p>
          <p class="cover-meta">${escapeHtml(meta)}</p>
        </div>`;
  }
}

function renderSlideBody(
  slide: DeckPlan['slides'][number],
  plan: DeckPlan,
  style: StyleSpec,
): string {
  const c = slide.content;
  switch (slide.layoutId) {
    case 'cover': {
      return renderCoverSlide(c, plan, style);
    }
    case 'agenda': {
      const items = asStringArray(c.items, 'items');
      const list = items
        .map(
          (item, index) =>
            `<div class="agenda-row"><span class="agenda-num">${String(index + 1).padStart(2, '0')}</span><span class="agenda-text">${escapeHtml(item)}</span></div>`,
        )
        .join('');
      return `<div class="agenda-list">${list}</div>`;
    }
    case 'section': {
      const number = asString(c.number, 'number');
      const title = asString(c.title, 'title');
      return `
        <div class="section-wrap">
          <span class="section-num">${escapeHtml(number)}</span>
          <h2 class="section-title">${escapeHtml(title)}</h2>
        </div>`;
    }
    case 'three-col': {
      const cols = asStringArray(c.columns, 'columns');
      const colTitles = optionalStringArray(c.columnTitles);
      const cards = cols
        .map((body, i) => {
          const t = colTitles[i] ?? `要点 ${i + 1}`;
          const lines = body.split('\n').map((line) => `<p>${escapeHtml(line)}</p>`).join('');
          return `<div class="col-card"><h3>${escapeHtml(t)}</h3><div class="col-body">${lines}</div></div>`;
        })
        .join('');
      return `<div class="three-col">${cards}</div>`;
    }
    case 'table': {
      const table = asTable(c.table, 'table');
      const caption = typeof c.caption === 'string' ? escapeHtml(c.caption) : '';
      return `
        <div class="table-wrap">${buildTableHtml(table, style)}</div>
        ${caption ? `<p class="table-caption">${caption}</p>` : ''}`;
    }
    case 'conclusion': {
      const points = asStringArray(c.points, 'points');
      const actions = optionalStringArray(c.actions);
      const pointHtml = points
        .map(
          (p, i) =>
            `<div class="point-row"><span class="point-num">${i + 1}</span><span>${escapeHtml(p)}</span></div>`,
        )
        .join('');
      const actionHtml = actions
        .map((a) => `<li>${escapeHtml(a)}</li>`)
        .join('');
      return `
        <div class="conclusion-points">${pointHtml}</div>
        <div class="actions-block">
          <p class="actions-label">下一步行动</p>
          <ul class="actions-list">${actionHtml}</ul>
        </div>`;
    }
    default:
      return `<p>${escapeHtml(slide.claim)}</p>`;
  }
}

function slideTitle(slide: DeckPlan['slides'][number]): string {
  const t = slide.content.title;
  if (typeof t === 'string' && t.length > 0) return t;
  return slide.claim;
}

function slideHeader(slide: DeckPlan['slides'][number], index: number): string {
  if (slide.layoutId === 'cover' || slide.layoutId === 'section') {
    return '';
  }
  const title = slideTitle(slide);
  const idx = String(index + 1).padStart(2, '0');
  return `
    <header class="slide-header">
      <h1 class="slide-title">${escapeHtml(title)}</h1>
      <span class="slide-index">${idx}</span>
    </header>`;
}

function slideFooter(plan: DeckPlan, style: StyleSpec): string {
  return `<footer class="slide-footer" style="color:${style.colors.muted}">${escapeHtml(plan.meta.title)}</footer>`;
}

function buildCss(style: StyleSpec): string {
  const t = style.typography;
  const c = style.colors;
  const surface = c.surface ?? '#f8fafc';
  const border = c.border ?? '#cbd5e1';
  const pointNumText = style.isDark ? '#111317' : '#ffffff';
  const tableHeaderText = style.isDark ? c.primary : c.text;
  const accentSoft = style.isDark ? c.surface ?? '#1B1F26' : c.tableHeader;
  return `
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 1280px; background: ${c.background}; font-family: ${FONT_FAMILY}; color: ${c.text}; }
    .slide {
      width: 1280px;
      height: 720px;
      overflow: hidden;
      position: relative;
      display: flex;
      flex-direction: column;
      background: ${c.background};
      padding: 0 0 48px 0;
      font-family: ${FONT_FAMILY};
      color: ${c.text};
    }
    .slide[data-layout="cover"] {
      padding: 0;
    }
    .slide-header {
      flex: 0 0 auto;
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      padding: 40px 80px 16px;
      border-bottom: 2px solid ${border};
    }
    .slide-title { font-size: ${t.slideTitle}px; font-weight: 600; line-height: 1.25; max-width: 1000px; color: ${c.text}; }
    .slide-index { font-size: ${t.caption}px; color: ${c.muted}; }
    .slide-body {
      flex: 1 1 auto;
      min-height: 0;
      padding: 24px 80px 8px;
      font-size: ${t.body}px;
      line-height: 1.5;
      overflow: hidden;
    }
    .slide[data-layout="cover"] .slide-body {
      padding: 0;
    }
    .slide-footer {
      position: absolute;
      left: 80px;
      right: 80px;
      bottom: 20px;
      font-size: ${t.caption}px;
    }
    .cover-hero { padding: 120px 80px; }
    .cover-title { font-size: ${t.coverTitle}px; font-weight: 700; color: ${c.primary}; line-height: 1.2; }
    .cover-sub { margin-top: 24px; font-size: 22px; color: ${c.text}; }
    .cover-meta { margin-top: 48px; font-size: ${t.caption}px; color: ${c.muted}; }

    /* Memo Cover */
    .cover-memo { width: 1280px; height: 720px; display: flex; flex-direction: column; background: ${c.background}; color: ${c.text}; }
    .cover-memo-topbar { height: 8px; background: ${c.primary}; flex: 0 0 auto; }
    .cover-memo-head { display: flex; justify-content: space-between; align-items: center; padding: 36px 80px 18px; border-bottom: 1px solid ${border}; flex: 0 0 auto; }
    .cover-memo-kicker { font-size: 13px; font-weight: 700; letter-spacing: 1.5px; color: ${c.primary}; }
    .cover-memo-badge { font-size: 12px; font-weight: 600; padding: 4px 12px; border: 1px solid ${c.primary}; color: ${c.primary}; border-radius: 4px; }
    .cover-memo-main { flex: 1 1 auto; display: flex; align-items: center; justify-content: space-between; padding: 0 80px; gap: 48px; }
    .cover-memo-left { flex: 1 1 auto; min-width: 0; }
    .cover-memo-title { font-size: 46px; font-weight: 700; line-height: 1.2; color: ${c.text}; }
    .cover-memo-sub { margin-top: 22px; font-size: 20px; line-height: 1.5; color: ${c.muted}; }
    .cover-memo-card { width: 320px; flex: 0 0 auto; background: ${surface}; border: 1px solid ${border}; border-top: 5px solid ${c.primary}; border-radius: 8px; padding: 28px; }
    .cover-memo-card-label { font-size: 13px; font-weight: 600; color: ${c.muted}; }
    .cover-memo-card-val { font-size: 56px; font-weight: 700; color: ${c.primary}; line-height: 1.1; margin-top: 10px; }
    .cover-memo-card-divider { height: 1px; background: ${border}; margin: 20px 0 16px; }
    .cover-memo-card-meta { font-size: 14px; color: ${c.text}; }
    .cover-memo-foot { flex: 0 0 auto; padding: 20px 80px 28px; border-top: 1px solid ${border}; display: flex; justify-content: space-between; font-size: 13px; color: ${c.muted}; }

    /* Strategy Cover */
    .cover-strategy { width: 1280px; height: 720px; display: flex; flex-direction: column; justify-content: space-between; background: ${c.background}; color: ${c.text}; }
    .cover-strategy-top { padding: 48px 80px 0; display: flex; justify-content: space-between; align-items: center; }
    .cover-strategy-kicker { font-size: 13px; font-weight: 700; letter-spacing: 1.5px; color: ${c.secondary}; }
    .cover-strategy-metric { font-size: 44px; font-weight: 700; color: ${c.primary}; line-height: 1; }
    .cover-strategy-hero { padding: 0 80px; }
    .cover-strategy-title { font-size: 48px; font-weight: 700; color: ${c.primary}; line-height: 1.2; max-width: 980px; }
    .cover-strategy-sub { margin-top: 18px; font-size: 20px; color: ${c.muted}; max-width: 860px; line-height: 1.5; }
    .cover-strategy-track { padding: 0 80px; }
    .cover-strategy-line { height: 2px; background: ${border}; margin-bottom: 18px; }
    .cover-strategy-nodes { display: flex; gap: 32px; }
    .cover-strategy-node { flex: 1; display: flex; align-items: center; gap: 12px; background: ${surface}; border: 1px solid ${border}; border-radius: 6px; padding: 14px 18px; }
    .cover-strategy-dot { font-size: 14px; font-weight: 700; color: #ffffff; background: ${c.primary}; padding: 4px 10px; border-radius: 4px; }
    .cover-strategy-node-label { font-size: 15px; font-weight: 600; color: ${c.text}; }
    .cover-strategy-foot { background: ${c.primary}; color: #ffffff; padding: 22px 80px; display: flex; justify-content: space-between; font-size: 14px; }

    /* Ledger Dark Cover */
    .cover-ledger { width: 1280px; height: 720px; padding: 32px; background: ${c.background}; color: ${c.text}; }
    .cover-ledger-frame { width: 100%; height: 100%; border: 1px solid ${border}; padding: 44px 56px; display: flex; flex-direction: column; justify-content: space-between; position: relative; overflow: hidden; }
    .cover-ledger-svg-wrap { position: absolute; right: 48px; top: 84px; }
    .cover-ledger-top { display: flex; justify-content: space-between; align-items: center; position: relative; }
    .cover-ledger-kicker { font-size: 13px; font-weight: 700; letter-spacing: 2px; color: ${c.primary}; }
    .cover-ledger-tag { font-size: 12px; color: ${c.muted}; border: 1px solid ${border}; padding: 4px 10px; border-radius: 4px; }
    .cover-ledger-body { max-width: 660px; position: relative; }
    .cover-ledger-title { font-size: 46px; font-weight: 700; line-height: 1.22; color: ${c.text}; }
    .cover-ledger-sub { margin-top: 20px; font-size: 20px; line-height: 1.5; color: ${c.muted}; }
    .cover-ledger-foot { border-top: 1px solid ${border}; padding-top: 24px; display: flex; justify-content: space-between; align-items: flex-end; position: relative; }
    .cover-ledger-stat { display: flex; align-items: baseline; gap: 16px; }
    .cover-ledger-stat-val { font-size: 36px; font-weight: 700; color: ${c.primary}; line-height: 1; }
    .cover-ledger-stat-lbl { font-size: 14px; color: ${c.muted}; }
    .cover-ledger-meta { font-size: 14px; color: ${c.muted}; }

    /* Editorial Annual Cover */
    .cover-editorial { width: 1280px; height: 720px; padding: 52px 80px; display: flex; flex-direction: column; justify-content: space-between; background: ${c.background}; color: ${c.text}; }
    .cover-editorial-head { border-bottom: 2px solid ${c.primary}; padding-bottom: 16px; display: flex; justify-content: space-between; align-items: baseline; }
    .cover-editorial-kicker { font-size: 13px; font-weight: 700; letter-spacing: 1.5px; color: ${c.accent}; }
    .cover-editorial-year { font-size: 20px; font-weight: 700; color: ${c.primary}; }
    .cover-editorial-body { max-width: 960px; }
    .cover-editorial-title { font-size: 50px; font-weight: 700; line-height: 1.18; color: ${c.primary}; }
    .cover-editorial-sub { margin-top: 22px; font-size: 21px; line-height: 1.5; color: ${c.secondary}; }
    .cover-editorial-index { border-top: 1px solid ${border}; padding-top: 22px; display: flex; align-items: center; gap: 36px; }
    .cover-editorial-item { display: flex; align-items: baseline; gap: 8px; font-size: 15px; color: ${c.text}; }
    .cover-editorial-num { font-size: 16px; font-weight: 700; color: ${c.accent}; }
    .cover-editorial-meta { margin-left: auto; font-size: 13px; color: ${c.muted}; }

    /* Data Report Cover */
    .cover-data { width: 1280px; height: 720px; display: flex; background: ${c.background}; color: ${c.text}; }
    .cover-data-left { width: 420px; flex: 0 0 auto; border-right: 1px solid ${border}; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 20px; background: ${surface}; }
    .cover-data-left-cap { font-size: 12px; font-weight: 700; letter-spacing: 1.5px; color: ${c.muted}; }
    .cover-data-right { flex: 1 1 auto; padding: 64px 72px; display: flex; flex-direction: column; justify-content: space-between; }
    .cover-data-pill { display: inline-block; align-self: flex-start; font-size: 12px; font-weight: 700; letter-spacing: 1.2px; color: #ffffff; background: ${c.primary}; padding: 5px 12px; border-radius: 4px; }
    .cover-data-title { font-size: 44px; font-weight: 700; line-height: 1.22; color: ${c.primary}; }
    .cover-data-sub { margin-top: 18px; font-size: 19px; line-height: 1.5; color: ${c.muted}; }
    .cover-data-foot { border-top: 2px solid ${c.primary}; padding-top: 20px; display: flex; justify-content: space-between; align-items: flex-end; }
    .cover-data-stat-val { font-size: 36px; font-weight: 700; color: ${c.text}; line-height: 1; }
    .cover-data-stat-lbl { font-size: 13px; color: ${c.muted}; margin-top: 6px; }
    .cover-data-meta { font-size: 14px; color: ${c.muted}; }

    /* Research Cover */
    .cover-research { width: 1280px; height: 720px; padding: 52px 80px; display: flex; flex-direction: column; justify-content: space-between; background: ${c.background}; color: ${c.text}; }
    .cover-research-top { display: flex; justify-content: space-between; align-items: center; padding-bottom: 16px; border-bottom: 1px solid ${border}; }
    .cover-research-kicker { font-size: 13px; font-weight: 700; letter-spacing: 1.5px; color: ${c.primary}; }
    .cover-research-year { font-size: 16px; font-weight: 700; color: ${c.secondary}; }
    .cover-research-body { max-width: 980px; }
    .cover-research-bar { width: 88px; height: 8px; background: ${c.secondary}; margin-bottom: 24px; }
    .cover-research-title { font-size: 46px; font-weight: 700; line-height: 1.2; color: ${c.primary}; }
    .cover-research-sub { margin-top: 20px; font-size: 20px; line-height: 1.5; color: ${c.muted}; }
    .cover-research-foot { border-top: 3px solid ${c.primary}; padding-top: 20px; display: flex; justify-content: space-between; align-items: center; }
    .cover-research-chips { display: flex; gap: 12px; }
    .cover-research-chip-primary { font-size: 13px; font-weight: 600; background: ${c.primary}; color: #ffffff; padding: 6px 14px; border-radius: 4px; }
    .cover-research-chip-secondary { font-size: 13px; font-weight: 600; background: ${c.secondary}; color: #ffffff; padding: 6px 14px; border-radius: 4px; }
    .cover-research-meta { font-size: 14px; color: ${c.muted}; }

    .agenda-list {
      display: flex;
      flex-direction: column;
      justify-content: center;
      height: 100%;
      gap: 28px;
    }
    .agenda-row { font-size: ${t.body}px; display: flex; gap: 16px; align-items: baseline; color: ${c.text}; }
    .agenda-num { color: ${c.accent}; font-weight: 700; min-width: 36px; }
    /* Section pages are intentionally sparse; centre vertically instead of
       leaving the title pinned to the top third. */
    .section-wrap {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 100%;
      padding: 80px;
      text-align: center;
    }
    .section-num { display: block; font-size: ${t.sectionNumber}px; font-weight: 700; color: ${c.secondary}; line-height: 1; }
    .section-title { margin-top: 32px; font-size: 36px; font-weight: 600; color: ${c.text}; }
    /* Stretch cards to the usable body height; otherwise a three-point page
       leaves three quarters of the canvas blank. */
    .three-col { display: flex; gap: 24px; height: 100%; align-items: stretch; }
    .col-card {
      flex: 1;
      border: 1px solid ${border};
      border-top: 3px solid ${c.primary};
      border-radius: 8px;
      padding: 20px 16px;
      background: ${surface};
      color: ${c.text};
      overflow: hidden;
    }
    .col-card h3 { font-size: 20px; color: ${c.primary}; margin-bottom: 16px; }
    .col-body p { margin-bottom: 12px; font-size: 18px; line-height: 1.6; color: ${c.text}; }
    .table-wrap { overflow: hidden; }
    .data-table {
      width: 100%;
      border-collapse: collapse;
      font-size: ${t.table}px;
      color: ${c.text};
    }
    .data-table th, .data-table td {
      border: 1px solid ${border};
      padding: 10px 12px;
      text-align: left;
      vertical-align: top;
      color: ${c.text};
    }
    .data-table th {
      color: ${tableHeaderText};
      font-weight: 600;
    }
    .table-caption { margin-top: 12px; font-size: ${t.caption}px; color: ${c.muted}; }
    .conclusion-points {
      display: flex;
      flex-direction: column;
      justify-content: center;
      flex: 1 1 auto;
      min-height: 0;
      gap: 28px;
    }
    .point-row { display: flex; gap: 12px; font-size: ${t.body}px; color: ${c.text}; }
    .point-num {
      display: inline-flex;
      width: 28px;
      height: 28px;
      align-items: center;
      justify-content: center;
      background: ${c.primary};
      color: ${pointNumText};
      border-radius: 50%;
      font-size: 14px;
      font-weight: 700;
      flex-shrink: 0;
    }
    .actions-block {
      flex: 0 0 auto;
      margin-top: 24px;
      padding-top: 16px;
      border-top: 1px solid ${accentSoft};
    }
    .actions-label { font-size: 14px; font-weight: 600; color: ${c.accent}; margin-bottom: 8px; }
    .actions-list { list-style: disc; padding-left: 24px; font-size: 15px; color: ${c.text}; }
    .actions-list li { margin-bottom: 6px; }
  `;
}

export function renderDeckToHtml(
  planInput: DeckPlan,
  style?: StyleSpec,
): string {
  const plan = deckPlanSchema.parse(planInput);
  const resolvedStyle = style ?? resolveStyleSpec(plan.meta.styleId);
  if (resolvedStyle.id === 'field-study' || resolvedStyle.id === 'object-launch') {
    return renderEditorial(plan, resolvedStyle);
  }
  if (resolvedStyle.id === 'quarterly-review') return renderQuarterlyReview(plan);
  const coverVariant = resolvedStyle.coverVariant ?? 'default';
  const slidesHtml = plan.slides
    .map((slide, index) => {
      const header = slideHeader(slide, index);
      const body = renderSlideBody(slide, plan, resolvedStyle);
      const footer = slide.layoutId === 'cover' ? '' : slideFooter(plan, resolvedStyle);
      return `<section class="slide" data-layout="${slide.layoutId}" data-cover-variant="${coverVariant}" data-slide-id="${escapeHtml(slide.id)}">
        ${header}
        <main class="slide-body">${body}</main>
        ${footer}
      </section>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(plan.meta.title)}</title>
  <style>${buildCss(resolvedStyle)}</style>
</head>
<body>
${slidesHtml}
</body>
</html>`;
}

export function countTablesInPlan(plan: DeckPlan): number {
  return plan.slides.filter((s) => s.layoutId === 'table').length;
}
