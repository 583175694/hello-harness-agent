import { resolveStyleSpec } from '../data/themes.js';
import { renderSvgIcon } from './icons.js';
import { pptChartSpecSchema, renderSvgChart } from './render-svg-chart.js';
import { pptDiagramSpecSchema, renderSvgDiagram } from './render-svg-diagram.js';

export type MaterializeResult = {
  html: string;
  chartCount: number;
  diagramCount: number;
  iconCount: number;
  microCount: number;
  errors: string[];
};

function decodeHtmlEntities(raw: string): string {
  return raw
    .replaceAll('&quot;', '"')
    .replaceAll('&#34;', '"')
    .replaceAll('&apos;', "'")
    .replaceAll('&#39;', "'")
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&');
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function detectStyleId(html: string, fallbackStyleId?: string): string | undefined {
  const match = /\bdata-ppt-style\s*=\s*(?:"([^"]+)"|'([^']+)')/iu.exec(html);
  const found = match?.[1] ?? match?.[2];
  return found?.trim() || fallbackStyleId;
}

const CHART_DIV_RE =
  /<div\b([^>]*\bdata-chart\s*=\s*(?:'([^']*)'|"([^"]*)")[^>]*)>([\s\S]*?)<\/div>/giu;

const DIAGRAM_DIV_RE =
  /<div\b([^>]*\bdata-diagram\s*=\s*(?:'([^']*)'|"([^"]*)")[^>]*)>([\s\S]*?)<\/div>/giu;

const ICON_TAG_RE =
  /<(span|i)\b([^>]*\bdata-icon\s*=\s*(?:'([^']*)'|"([^"]*)")[^>]*)>([\s\S]*?)<\/\1>/giu;

const DELTA_TAG_RE =
  /<span\b([^>]*\bdata-delta\s*=\s*(?:'([^']*)'|"([^"]*)")[^>]*)>([\s\S]*?)<\/span>/giu;

const STATUS_TAG_RE =
  /<span\b([^>]*\bdata-status\s*=\s*(?:'([^']*)'|"([^"]*)")[^>]*)>([\s\S]*?)<\/span>/giu;

const BAR_DIV_RE =
  /<div\b([^>]*\bdata-bar\s*=\s*(?:'([^']*)'|"([^"]*)")[^>]*)>([\s\S]*?)<\/div>/giu;

function stripAttr(attrs: string, name: string): string {
  return attrs
    .replace(new RegExp(`\\s*\\b${name}\\s*=\\s*(?:"[^"]*"|'[^']*')`, 'giu'), '')
    .trim();
}

function readAttr(attrs: string, name: string): string | undefined {
  const match = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'iu').exec(attrs);
  return (match?.[1] ?? match?.[2])?.trim();
}

export function materializePptComponents(
  htmlInput: string,
  fallbackStyleId?: string,
): MaterializeResult {
  const styleId = detectStyleId(htmlInput, fallbackStyleId);
  const style = resolveStyleSpec(styleId);
  const errors: string[] = [];
  let chartCount = 0;
  let diagramCount = 0;
  let iconCount = 0;
  let microCount = 0;

  let html = htmlInput.replace(
    CHART_DIV_RE,
    (fullMatch, attrs: string, singleRaw?: string, doubleRaw?: string) => {
      const rawJson = decodeHtmlEntities((singleRaw ?? doubleRaw ?? '').trim());
      if (!rawJson) return fullMatch;
      try {
        const parsed = pptChartSpecSchema.parse(JSON.parse(rawJson));
        const svg = renderSvgChart(parsed, styleId);
        chartCount += 1;
        // Preserve validated series in the preview even after SVG materialization.
        // A separate attribute keeps repeated preview/export passes idempotent.
        const cleanAttrs = stripAttr(stripAttr(attrs, 'data-chart'), 'data-ppt-series');
        const source = escapeHtml(JSON.stringify(parsed));
        return `<div${cleanAttrs ? ` ${cleanAttrs}` : ''} data-ppt-series="${source}">${svg}</div>`;
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        errors.push(`data-chart parse error: ${msg}`);
        return fullMatch;
      }
    },
  );

  html = html.replace(
    DIAGRAM_DIV_RE,
    (fullMatch, attrs: string, singleRaw?: string, doubleRaw?: string) => {
      const rawJson = decodeHtmlEntities((singleRaw ?? doubleRaw ?? '').trim());
      if (!rawJson) return fullMatch;
      try {
        const parsed = pptDiagramSpecSchema.parse(JSON.parse(rawJson));
        const svg = renderSvgDiagram(parsed, styleId);
        diagramCount += 1;
        const cleanAttrs = stripAttr(attrs, 'data-diagram');
        return `<div${cleanAttrs ? ` ${cleanAttrs}` : ''}>${svg}</div>`;
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        errors.push(`data-diagram parse error: ${msg}`);
        return fullMatch;
      }
    },
  );

  html = html.replace(
    ICON_TAG_RE,
    (
      fullMatch,
      tagName: string,
      attrs: string,
      singleName?: string,
      doubleName?: string,
    ) => {
      const iconName = (singleName ?? doubleName ?? '').trim();
      if (!iconName) return fullMatch;
      const sizeAttr = readAttr(attrs, 'data-size');
      const colorAttr = readAttr(attrs, 'data-color');
      const parsedSize = sizeAttr ? Number(sizeAttr) : undefined;
      const svg = renderSvgIcon(iconName, {
        size: parsedSize && Number.isFinite(parsedSize) ? parsedSize : undefined,
        color: colorAttr,
      });
      if (!svg) {
        errors.push(`unknown data-icon: "${iconName}"`);
        return fullMatch;
      }
      iconCount += 1;
      const cleanAttrs = stripAttr(
        stripAttr(stripAttr(attrs, 'data-icon'), 'data-size'),
        'data-color',
      );
      return `<${tagName}${cleanAttrs ? ` ${cleanAttrs}` : ''}>${svg}</${tagName}>`;
    },
  );

  html = html.replace(
    DELTA_TAG_RE,
    (fullMatch, attrs: string, singleVal?: string, doubleVal?: string) => {
      const val = (singleVal ?? doubleVal ?? '').trim();
      if (!val) return fullMatch;
      const isNegative = val.startsWith('-');
      const bg = isNegative
        ? style.isDark
          ? '#3B1818'
          : '#FEE2E2'
        : style.isDark
          ? '#123524'
          : '#DCFCE7';
      const fg = isNegative
        ? style.isDark
          ? '#FCA5A5'
          : '#B91C1C'
        : style.isDark
          ? '#6EE7B7'
          : '#15803D';
      const arrow = isNegative ? '▼' : '▲';
      microCount += 1;
      const cleanAttrs = stripAttr(attrs, 'data-delta');
      return `<span${cleanAttrs ? ` ${cleanAttrs}` : ''} style="display:inline-block;padding:2px 10px;border-radius:999px;background:${bg};color:${fg};font-size:12px;font-weight:700;white-space:nowrap;">${escapeHtml(val)}\u00A0${arrow}</span>`;
    },
  );

  html = html.replace(
    STATUS_TAG_RE,
    (fullMatch, attrs: string, singleVal?: string, doubleVal?: string) => {
      const status = (singleVal ?? doubleVal ?? '').trim().toLowerCase();
      if (!status) return fullMatch;
      let svg: string;
      if (status === 'full') {
        svg = `<svg width="18" height="18" viewBox="0 0 20 20" xmlns="http://www.w3.org/2000/svg"><circle cx="10" cy="10" r="9" fill="#16A34A"/><polyline points="6 10.5 9 13.5 14.5 7.5" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
      } else if (status === 'partial') {
        svg = `<svg width="18" height="18" viewBox="0 0 20 20" xmlns="http://www.w3.org/2000/svg"><circle cx="10" cy="10" r="9" fill="#D97706"/><line x1="6" y1="10" x2="14" y2="10" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/></svg>`;
      } else {
        svg = `<svg width="18" height="18" viewBox="0 0 20 20" xmlns="http://www.w3.org/2000/svg"><circle cx="10" cy="10" r="9" fill="${style.isDark ? '#374151' : '#CBD5E1'}"/><line x1="7" y1="7" x2="13" y2="13" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/><line x1="13" y1="7" x2="7" y2="13" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/></svg>`;
      }
      microCount += 1;
      const cleanAttrs = stripAttr(attrs, 'data-status');
      return `<span${cleanAttrs ? ` ${cleanAttrs}` : ''} style="display:inline-flex;align-items:center;justify-content:center;">${svg}</span>`;
    },
  );

  html = html.replace(
    BAR_DIV_RE,
    (fullMatch, attrs: string, singleVal?: string, doubleVal?: string) => {
      const rawPct = Number((singleVal ?? doubleVal ?? '').trim());
      if (!Number.isFinite(rawPct)) return fullMatch;
      const pct = Math.max(0, Math.min(100, rawPct));
      const label = readAttr(attrs, 'data-bar-label') ?? `${pct}%`;
      const track = style.isDark ? '#252A34' : '#E2E8F0';
      const fill = style.colors.primary;
      microCount += 1;
      const cleanAttrs = stripAttr(stripAttr(attrs, 'data-bar'), 'data-bar-label');
      const svg =
        `<svg width="136" height="18" viewBox="0 0 136 18" xmlns="http://www.w3.org/2000/svg">` +
        `<rect x="0" y="5" width="90" height="8" rx="4" fill="${track}"/>` +
        `<rect x="0" y="5" width="${Math.max(3, (pct / 100) * 90).toFixed(1)}" height="8" rx="4" fill="${fill}"/>` +
        `<text x="98" y="13" font-size="11" font-weight="600" fill="${style.colors.text}">${escapeHtml(label)}</text>` +
        `</svg>`;
      return `<div${cleanAttrs ? ` ${cleanAttrs}` : ''}>${svg}</div>`;
    },
  );

  return { html, chartCount, diagramCount, iconCount, microCount, errors };
}
