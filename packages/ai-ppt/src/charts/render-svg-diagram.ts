import { z } from 'zod';
import { resolveStyleSpec } from '../data/themes.js';
import { FONT_FAMILY } from '../types.js';

export const architectureLayerSchema = z.object({
  label: z.string().min(1),
  items: z.array(z.string().min(1)).min(1).max(6),
  accent: z.boolean().optional(),
});

export const flywheelNodeSchema = z.object({
  title: z.string().min(1),
  subtitle: z.string().optional(),
});

export const pptDiagramSpecSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('architecture'),
    title: z.string().optional(),
    width: z.number().min(360).max(1200).optional(),
    height: z.number().min(200).max(600).optional(),
    layers: z.array(architectureLayerSchema).min(2).max(5),
  }),
  z.object({
    type: z.literal('flywheel'),
    title: z.string().optional(),
    centerTitle: z.string().optional(),
    width: z.number().min(360).max(1200).optional(),
    height: z.number().min(240).max(600).optional(),
    nodes: z.array(flywheelNodeSchema).min(3).max(5),
  }),
]);

export type PptDiagramSpec = z.infer<typeof pptDiagramSpecSchema>;

const DEFAULT_PALETTE = ['#1a4d8f', '#2d6bb3', '#c45c26', '#0f766e', '#64748b'];

function esc(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function wrapSvgLabel(text: string, maxUnits: number): string[] {
  const unitOf = (ch: string) =>
    /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/u.test(ch) ? 1 : 0.55;
  let totalUnits = 0;
  for (const ch of text) totalUnits += unitOf(ch);
  if (totalUnits <= maxUnits || text.length <= 2) return [text];

  const target = totalUnits / 2;
  let bestIdx = 1;
  let bestDiff = Infinity;
  let acc = 0;
  for (let i = 0; i < text.length - 1; i += 1) {
    acc += unitOf(text[i]!);
    const diff = Math.abs(acc - target);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestIdx = i + 1;
    }
  }
  const line1 = text.slice(0, bestIdx).trim();
  const line2 = text.slice(bestIdx).trim();
  if (!line1 || !line2) return [text];
  return [line1, line2];
}

function renderArchitectureDiagram(
  spec: Extract<PptDiagramSpec, { type: 'architecture' }>,
  styleId?: string,
): string {
  const style = resolveStyleSpec(styleId);
  const w = spec.width ?? 1080;
  const h = spec.height ?? 420;
  const palette = style.colors.chartPalette?.length ? style.colors.chartPalette : DEFAULT_PALETTE;
  const surface = style.colors.surface ?? '#F8FAFC';
  const border = style.colors.border ?? '#CBD5E1';
  const topPad = spec.title ? 40 : 12;
  const availH = h - topPad - 12;
  const layerCount = spec.layers.length;
  const rowGap = 12;
  const rowH = (availH - rowGap * (layerCount - 1)) / layerCount;
  const labelW = 176;
  const contentX = labelW + 14;
  const contentW = w - contentX - 8;

  const titleEl = spec.title
    ? `<text x="8" y="24" font-size="15" font-weight="700" fill="${style.colors.text}">${esc(spec.title)}</text>`
    : '';

  const rows = spec.layers
    .map((layer, lIdx) => {
      const y = topPad + lIdx * (rowH + rowGap);
      const bandColor = layer.accent
        ? style.colors.accent
        : palette[lIdx % palette.length]!;
      const itemCount = layer.items.length;
      const boxGap = 10;
      const boxW = (contentW - boxGap * (itemCount - 1)) / itemCount;
      const labelCenterX = (8 + (labelW - 8) / 2).toFixed(1);
      const labelLines = wrapSvgLabel(layer.label, 9.5);
      const labelTextEl =
        labelLines.length === 1
          ? `<text x="${labelCenterX}" y="${(y + rowH / 2 + 5).toFixed(1)}" text-anchor="middle" font-size="13" font-weight="700" fill="#ffffff">${esc(labelLines[0]!)}</text>`
          : `<text x="${labelCenterX}" y="${(y + rowH / 2 - 4).toFixed(1)}" text-anchor="middle" font-size="12" font-weight="700" fill="#ffffff"><tspan x="${labelCenterX}">${esc(labelLines[0]!)}</tspan><tspan x="${labelCenterX}" dy="16">${esc(labelLines[1]!)}</tspan></text>`;

      const leftBand =
        `<rect x="8" y="${y.toFixed(1)}" width="${labelW - 8}" height="${rowH.toFixed(1)}" rx="6" fill="${bandColor}"/>` +
        labelTextEl;

      const boxes = layer.items
        .map((item, iIdx) => {
          const bx = contentX + iIdx * (boxW + boxGap);
          return (
            `<rect x="${bx.toFixed(1)}" y="${y.toFixed(1)}" width="${boxW.toFixed(1)}" height="${rowH.toFixed(1)}" rx="6" fill="${surface}" stroke="${layer.accent ? bandColor : border}" stroke-width="${layer.accent ? '1.5' : '1'}"/>` +
            `<text x="${(bx + boxW / 2).toFixed(1)}" y="${(y + rowH / 2 + 5).toFixed(1)}" text-anchor="middle" font-size="13" font-weight="600" fill="${style.colors.text}">${esc(item)}</text>`
          );
        })
        .join('');

      return leftBand + boxes;
    })
    .join('');

  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Noto Sans CJK SC, Noto Sans SC, Microsoft YaHei, sans-serif" style="display:block;max-width:100%;max-height:100%;width:auto;height:auto;margin:0 auto;" xmlns="http://www.w3.org/2000/svg">${titleEl}${rows}</svg>`;
}

function renderFlywheelDiagram(
  spec: Extract<PptDiagramSpec, { type: 'flywheel' }>,
  styleId?: string,
): string {
  const style = resolveStyleSpec(styleId);
  const w = spec.width ?? 640;
  const h = spec.height ?? 420;
  const palette = style.colors.chartPalette?.length ? style.colors.chartPalette : DEFAULT_PALETTE;
  const surface = style.colors.surface ?? '#F8FAFC';
  const border = style.colors.border ?? '#CBD5E1';
  const topPad = spec.title ? 34 : 10;
  const availH = h - topPad - 10;
  const cx = w / 2;
  const cy = topPad + availH / 2;
  const ringR = Math.min(availH * 0.36, w * 0.31);
  const cardW = 146;
  const cardH = 56;
  const count = spec.nodes.length;

  const titleEl = spec.title
    ? `<text x="16" y="24" font-size="15" font-weight="700" fill="${style.colors.text}">${esc(spec.title)}</text>`
    : '';

  const ringEl = `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${ringR.toFixed(1)}" fill="none" stroke="${style.colors.primary}" stroke-width="2.5" stroke-dasharray="8 6"/>`;

  const centerCircle =
    `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="40" fill="${style.colors.primary}"/>` +
    `<text x="${cx.toFixed(1)}" y="${(cy + 5).toFixed(1)}" text-anchor="middle" font-size="13" font-weight="700" fill="${style.isDark ? '#111317' : '#ffffff'}">${esc(spec.centerTitle ?? '增长飞轮')}</text>`;

  const nodesEl = spec.nodes
    .map((node, idx) => {
      const angle = ((idx * 360) / count - 90) * (Math.PI / 180);
      const nx = cx + ringR * Math.cos(angle);
      const ny = cy + ringR * Math.sin(angle);
      const rx = nx - cardW / 2;
      const ry = ny - cardH / 2;
      const accentColor = palette[idx % palette.length]!;

      // Directional arrow on the ring midpoint toward next node
      const nextAngle = (((idx + 0.5) * 360) / count - 90) * (Math.PI / 180);
      const ax = cx + ringR * Math.cos(nextAngle);
      const ay = cy + ringR * Math.sin(nextAngle);
      const tangentAngle = nextAngle + Math.PI / 2;
      const tipX = ax + Math.cos(tangentAngle) * 7;
      const tipY = ay + Math.sin(tangentAngle) * 7;
      const b1X = ax - Math.cos(tangentAngle) * 5 + Math.cos(nextAngle) * 5;
      const b1Y = ay - Math.sin(tangentAngle) * 5 + Math.sin(nextAngle) * 5;
      const b2X = ax - Math.cos(tangentAngle) * 5 - Math.cos(nextAngle) * 5;
      const b2Y = ay - Math.sin(tangentAngle) * 5 - Math.sin(nextAngle) * 5;

      const arrow = `<polygon points="${tipX.toFixed(1)},${tipY.toFixed(1)} ${b1X.toFixed(1)},${b1Y.toFixed(1)} ${b2X.toFixed(1)},${b2Y.toFixed(1)}" fill="${style.colors.primary}"/>`;

      const titleY = node.subtitle ? ry + 26 : ry + 36;
      const card =
        `<rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${cardW}" height="${cardH}" rx="8" fill="${surface}" stroke="${border}" stroke-width="1.2"/>` +
        `<rect x="${rx.toFixed(1)}" y="${ry.toFixed(1)}" width="${cardW}" height="4" rx="2" fill="${accentColor}"/>` +
        `<text x="${nx.toFixed(1)}" y="${titleY.toFixed(1)}" text-anchor="middle" font-size="13" font-weight="700" fill="${style.colors.text}">${esc(node.title)}</text>` +
        (node.subtitle
          ? `<text x="${nx.toFixed(1)}" y="${(ry + 46).toFixed(1)}" text-anchor="middle" font-size="11" fill="${style.colors.muted}">${esc(node.subtitle)}</text>`
          : '');

      return arrow + card;
    })
    .join('');

  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Noto Sans CJK SC, Noto Sans SC, Microsoft YaHei, sans-serif" style="display:block;max-width:100%;max-height:100%;width:auto;height:auto;margin:0 auto;" xmlns="http://www.w3.org/2000/svg">${titleEl}${ringEl}${centerCircle}${nodesEl}</svg>`;
}

export function renderSvgDiagram(specInput: PptDiagramSpec, styleId?: string): string {
  const spec = pptDiagramSpecSchema.parse(specInput);
  if (spec.type === 'architecture') {
    return renderArchitectureDiagram(spec, styleId);
  }
  return renderFlywheelDiagram(spec, styleId);
}
