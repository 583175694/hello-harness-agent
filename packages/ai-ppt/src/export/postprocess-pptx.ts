import JSZip from 'jszip';

const SLIDE_WIDTH_EMU = 12_192_000; // 13.333 in
const SLIDE_HEIGHT_EMU = 6_858_000; // 7.5 in
const SLIDE_XML_RE = /^ppt\/slides\/slide\d+\.xml$/u;
const MEDIA_SVG_RE = /^ppt\/media\/[^/]+\.svg$/u;

const DEFAULT_FONT_MAP: Record<string, string> = {
  'Noto Sans CJK SC': 'Microsoft YaHei',
};

export type PostprocessPptxOptions = {
  /**
   * XML 内字体名映射（默认将 Linux 专有字体名 `Noto Sans CJK SC` 映射为
   * 跨端兼容性更好的 `Microsoft YaHei`，消除 WPS 缺字体告警与字宽膨胀）。
   * 传入 `{}` 可禁用字体映射。
   */
  fontMap?: Record<string, string>;
  /** 1-based slide index → per-table array of `<tr>` heights in EMU (fixes `<a:tr h="0">`). */
  tableRowHeights?: Record<number, number[][]>;
};

export function isZipBuffer(buffer: Buffer): boolean {
  return buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
}

/**
 * 对 dom-to-pptx 产出的 PPTX 做轻量级 OOXML 后处理，修正 3 类跨端（尤其是 WPS）失真：
 *   1. 多行文本框（`wrap="square"`）：移除 `<a:spAutoFit/>` 改为 `<a:noAutofit/>`，
 *      并为纯正文文本框增加少量高度余量，防止 WPS 框高塌缩至 1 行导致文字溢出。
 *   2. 固定点数行距（`<a:spcPts>`）：按 0.90 系数适度收紧偏松行距（保底 1.15× 字号），
 *      抵消 WPS/PowerPoint 绝对行距偏大把正文顶出卡片底边的问题。
 *   3. 单行文本框（`wrap="none"`）：按段落对齐方式扩宽 `cx`（右对齐锁死右边界向左扩、
 *      居中双向扩、左对齐向右扩），消除字体回退时文字溢出窄框与右边界不齐。
 *   4. 字体名跨端映射：将 `Noto Sans CJK SC` 映射为 `Microsoft YaHei`。
 */
export async function postprocessPptxBuffer(
  buffer: Buffer,
  options: PostprocessPptxOptions = {},
): Promise<Buffer> {
  if (!isZipBuffer(buffer)) return buffer;

  const fontMap = options.fontMap ?? DEFAULT_FONT_MAP;
  const zip = await JSZip.loadAsync(buffer);

  const slidePaths = Object.keys(zip.files).filter((name) => SLIDE_XML_RE.test(name));
  for (const slidePath of slidePaths) {
    const file = zip.file(slidePath);
    if (!file) continue;
    const xml = await file.async('string');
    const slideMatch = /slide(\d+)\.xml$/u.exec(slidePath);
    const slideNum = slideMatch ? Number.parseInt(slideMatch[1] ?? '0', 10) : 0;
    const slideTableRowHeights = slideNum > 0 ? options.tableRowHeights?.[slideNum] : undefined;
    const patched = postprocessSlideXml(xml, fontMap, slideTableRowHeights);
    if (patched !== xml) {
      zip.file(slidePath, patched);
    }
  }

  const svgPaths = Object.keys(zip.files).filter((name) => MEDIA_SVG_RE.test(name));
  for (const svgPath of svgPaths) {
    const file = zip.file(svgPath);
    if (!file) continue;
    const svg = await file.async('string');
    const patched = postprocessBorderSvg(svg);
    if (patched !== svg) {
      zip.file(svgPath, patched);
    }
  }

  return zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

export function postprocessSlideXml(
  xml: string,
  fontMap: Record<string, string> = DEFAULT_FONT_MAP,
  slideTableRowHeights?: number[][],
): string {
  const containers = collectVisualContainers(xml);
  const textShapes = collectTextShapes(xml);
  let shapeOrder = 0;

  let result = xml.replace(/<p:sp\b[\s\S]*?<\/p:sp>/gu, (shapeXml) => {
    const order = shapeOrder;
    shapeOrder += 1;
    return patchTextShape(shapeXml, order, containers, textShapes);
  });

  if (slideTableRowHeights && slideTableRowHeights.length > 0) {
    result = patchTableRowHeights(result, slideTableRowHeights);
  }

  for (const [from, to] of Object.entries(fontMap)) {
    if (!from || !to || from === to) continue;
    const escaped = escapeRegExp(from);
    result = result.replace(
      new RegExp(`(<(?:a:latin|a:ea|a:cs)\\b[^>]*\\btypeface=")${escaped}(")`, 'gu'),
      `$1${to}$2`,
    );
  }

  return result;
}

type ShapeBox = { x: number; y: number; cx: number; cy: number };
type ContainerEntry = ShapeBox & { order: number };

const XFRM_RE =
  /(<a:xfrm\b[^>]*>[\s\S]*?<a:off\s+x=")(-?\d+)("\s+y=")(-?\d+)("\s*\/>\s*<a:ext\s+cx=")(\d+)("\s+cy=")(\d+)("\s*\/>)/u;
const CONTAIN_TOLERANCE_EMU = 9_525; // 1 px
const CONTAINER_INSET_EMU = 57_150; // 6 px

function hasVisualBoxStyle(shapeXml: string): boolean {
  const spPrMatch = /<p:spPr\b[^>]*>([\s\S]*?)<\/p:spPr>/u.exec(shapeXml);
  const spPr = spPrMatch?.[1] ?? '';
  const hasVisibleLine =
    /<a:ln\b[^>]*>[\s\S]*?<a:(?:solidFill|gradFill|pattFill)\b[\s\S]*?<\/a:ln>/u.test(spPr) ||
    /<a:ln\b[^>]*\bw="[^"]+"\s*\/>/u.test(spPr);
  const spPrWithoutLn = spPr.replace(/<a:ln\b[\s\S]*?<\/a:ln>/gu, '');
  const hasVisibleFill = /<a:(?:solidFill|gradFill|pattFill|blipFill)\b/u.test(spPrWithoutLn);
  return hasVisibleFill || hasVisibleLine;
}

function readShapeBox(shapeXml: string): ShapeBox | null {
  const match = XFRM_RE.exec(shapeXml);
  if (!match) return null;
  return {
    x: Number.parseInt(match[2] ?? '0', 10),
    y: Number.parseInt(match[4] ?? '0', 10),
    cx: Number.parseInt(match[6] ?? '0', 10),
    cy: Number.parseInt(match[8] ?? '0', 10),
  };
}

function patchTableRowHeights(xml: string, tableHeights: number[][]): string {
  let tableIdx = 0;
  return xml.replace(/<p:graphicFrame\b[\s\S]*?<\/p:graphicFrame>/gu, (frameXml) => {
    if (!frameXml.includes('<a:tbl>')) return frameXml;
    const heights = tableHeights[tableIdx];
    tableIdx += 1;
    if (!heights || heights.length === 0) return frameXml;

    let rowIdx = 0;
    let totalHeight = 0;
    let patchedFrame = frameXml.replace(/<a:tr\b([^>]*)\bh="\d+"/gu, (m, attrs: string) => {
      const h = heights[rowIdx];
      rowIdx += 1;
      if (h !== undefined && h > 0) {
        totalHeight += h;
        return `<a:tr${attrs}h="${h}"`;
      }
      return m;
    });

    if (totalHeight > 0) {
      patchedFrame = patchedFrame.replace(
        /(<p:xfrm\b[^>]*>[\s\S]*?<a:ext\s+cx="\d+"\s+cy=")(\d+)("\s*\/>)/u,
        (_, prefix: string, oldCyStr: string, suffix: string) => {
          const oldCy = Number.parseInt(oldCyStr, 10) || 0;
          return `${prefix}${Math.max(oldCy, totalHeight)}${suffix}`;
        },
      );
    }

    return patchedFrame;
  });
}

function collectVisualContainers(xml: string): ContainerEntry[] {
  const containers: ContainerEntry[] = [];
  let order = 0;
  for (const match of xml.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/gu)) {
    const shapeXml = match[0];
    if (hasVisualBoxStyle(shapeXml)) {
      const box = readShapeBox(shapeXml);
      if (
        box &&
        !(box.cx >= SLIDE_WIDTH_EMU * 0.98 && box.cy >= SLIDE_HEIGHT_EMU * 0.98)
      ) {
        containers.push({ ...box, order });
      }
    }
    order += 1;
  }
  return containers;
}

function collectTextShapes(xml: string): ContainerEntry[] {
  const shapes: ContainerEntry[] = [];
  let order = 0;
  for (const match of xml.matchAll(/<p:sp\b[\s\S]*?<\/p:sp>/gu)) {
    const shapeXml = match[0];
    if (shapeXml.includes('<p:txBody>') && shapeXml.includes('<a:t>')) {
      const box = readShapeBox(shapeXml);
      if (
        box &&
        !(box.cx >= SLIDE_WIDTH_EMU * 0.98 && box.cy >= SLIDE_HEIGHT_EMU * 0.98)
      ) {
        shapes.push({ ...box, order });
      }
    }
    order += 1;
  }
  return shapes;
}

function findContainingBox(
  box: ShapeBox,
  order: number,
  containers: ContainerEntry[],
): ContainerEntry | undefined {
  let best: ContainerEntry | undefined;
  let bestArea = Infinity;
  const right = box.x + box.cx;
  const bottom = box.y + box.cy;

  for (const c of containers) {
    if (c.order >= order) break;
    if (
      c.x <= box.x + CONTAIN_TOLERANCE_EMU &&
      c.x + c.cx >= right - CONTAIN_TOLERANCE_EMU &&
      c.y <= box.y + CONTAIN_TOLERANCE_EMU &&
      c.y + c.cy >= bottom - CONTAIN_TOLERANCE_EMU
    ) {
      const area = c.cx * c.cy;
      if (area < bestArea) {
        bestArea = area;
        best = c;
      }
    }
  }
  return best;
}

function horizontalBoundsForShape(
  box: ShapeBox,
  order: number,
  containers: ContainerEntry[],
  textShapes: ContainerEntry[],
  hasVisualBox: boolean,
): { minX: number; maxRight: number } {
  const parent = findContainingBox(box, order, containers);
  let minX = 0;
  let maxRight = SLIDE_WIDTH_EMU;

  if (parent) {
    const originalLeftGap = Math.max(0, box.x - parent.x);
    const originalRightGap = Math.max(0, parent.x + parent.cx - (box.x + box.cx));
    const rightInset = Math.min(
      originalRightGap,
      Math.min(originalLeftGap, CONTAINER_INSET_EMU),
    );
    const leftInset = Math.min(
      originalLeftGap,
      Math.min(originalRightGap, CONTAINER_INSET_EMU),
    );
    minX = Math.min(box.x, parent.x + leftInset);
    maxRight = Math.max(box.x + box.cx, parent.x + parent.cx - rightInset);
  }

  // Clamp against sibling visual boxes and borderless text shapes on the same
  // horizontal band so expanding a tag or column never collides with its neighbor.
  const boxBottom = box.y + box.cy;
  const boxRight = box.x + box.cx;
  const SIBLING_GAP_EMU = hasVisualBox ? 38_100 : 95_250; // ~4 px for chips, ~10 px for borderless columns
  const seenOrders = new Set<number>();
  for (const c of [...containers, ...textShapes]) {
    if (seenOrders.has(c.order)) continue;
    seenOrders.add(c.order);
    if (c.order === order) continue;
    if (parent && c.order === parent.order) continue;
    const cBottom = c.y + c.cy;
    const cRight = c.x + c.cx;
    const isContaining =
      c.x <= box.x + CONTAIN_TOLERANCE_EMU &&
      cRight >= boxRight - CONTAIN_TOLERANCE_EMU &&
      c.y <= box.y + CONTAIN_TOLERANCE_EMU &&
      cBottom >= boxBottom - CONTAIN_TOLERANCE_EMU;
    if (isContaining) continue;
    const isContained =
      box.x <= c.x + CONTAIN_TOLERANCE_EMU &&
      boxRight >= cRight - CONTAIN_TOLERANCE_EMU &&
      box.y <= c.y + CONTAIN_TOLERANCE_EMU &&
      boxBottom >= cBottom - CONTAIN_TOLERANCE_EMU;
    if (isContained) continue;

    const vOverlap = Math.min(boxBottom, cBottom) - Math.max(box.y, c.y);
    const minH = Math.min(box.cy, c.cy);
    if (minH <= 0 || vOverlap / minH < 0.5) continue;

    if (c.x >= boxRight - CONTAIN_TOLERANCE_EMU) {
      maxRight = Math.min(maxRight, Math.max(boxRight, c.x - SIBLING_GAP_EMU));
    } else if (cRight <= box.x + CONTAIN_TOLERANCE_EMU) {
      minX = Math.max(minX, Math.min(box.x, cRight + SIBLING_GAP_EMU));
    }
  }

  return { minX, maxRight };
}

function patchTextShape(
  shapeXml: string,
  order: number,
  containers: ContainerEntry[],
  textShapes: ContainerEntry[],
): string {
  if (!shapeXml.includes('<p:txBody>')) return shapeXml;
  if (!shapeXml.includes('<a:t>')) return shapeXml;

  const bodyPrMatch = /<a:bodyPr\b([^>]*)>([\s\S]*?)<\/a:bodyPr>/u.exec(shapeXml);
  const bodyPrAttrs = bodyPrMatch?.[1] ?? '';
  const wrapMatch = /\bwrap="(square|none)"/u.exec(bodyPrAttrs);
  const wrapMode = wrapMatch?.[1];
  const hasVisualBox = hasVisualBoxStyle(shapeXml);

  let updated = shapeXml;

  // 1. 校准固定点数行距 <a:spcPts>
  // Top-anchored text needs a first-line baseline correction only. Applying
  // that correction to every explicit line accumulates drift down the page.
  const explicitLines = !hasVisualBox && wrapMode === 'square' &&
    bodyPrAttrs.includes('anchor="t"') && (shapeXml.match(/<a:p>/gu)?.length ?? 0) > 1;
  let paragraph = 0;
  updated = updated.replace(/<a:p\b[^>]*>[\s\S]*?<\/a:p>/gu, (paraXml) => {
    const first = paragraph++ === 0;
    if (explicitLines && !first) return paraXml;
    return calibrateParagraphLineSpacing(paraXml, explicitLines ? boxHeightPoints(shapeXml) : 0);
  });

  const box = readShapeBox(updated);
  const bounds = box
    ? horizontalBoundsForShape(box, order, containers, textShapes, hasVisualBox)
    : { minX: 0, maxRight: SLIDE_WIDTH_EMU };

  // 2. 多行文本框：移除 <a:spAutoFit/> 并为纯正文/列表文本框增加高/宽余量（夹紧在父容器内）
  if (wrapMode === 'square') {
    updated = updated.replace(/<a:spAutoFit\s*\/>/gu, '<a:noAutofit/>');
    if (!hasVisualBox) {
      updated = patchShapeBox(updated, ({ x, y, cx, cy }) => {
        const extraW = Math.round(cx * 0.05);
        const extraH = Math.max(Math.round(cy * 0.12), 45_720);
        const newCx = Math.min(bounds.maxRight - x, cx + extraW);
        const newCy = Math.min(SLIDE_HEIGHT_EMU - y, cy + extraH);
        return { x, y, cx: Math.max(cx, newCx), cy: Math.max(cy, newCy) };
      });
    }
    return updated;
  }

  // 3. 单行文本框（wrap="none"）：按对齐方式扩宽，锁定对齐锚点并夹紧在父容器内
  if (wrapMode === 'none') {
    const algnMatch = /<a:pPr\b[^>]*\balgn="(l|r|ctr|just)"/u.exec(updated);
    const algn = algnMatch?.[1] ?? 'l';
    updated = patchShapeBox(updated, ({ x, y, cx, cy }) => {
      // 小正圆/小方序号徽章（如 16×16px 的圆圈序号）不能扩宽，否则会被拉成椭圆。
      if (hasVisualBox && cx <= 350_000 && cy <= 350_000 && Math.abs(cx - cy) <= 30_000) {
        return { x, y, cx, cy };
      }

      const delta = hasVisualBox
        ? Math.max(Math.round(cx * 0.08), 76_200)
        : Math.max(Math.round(cx * 0.18), 140_000);

      if (algn === 'r') {
        const rightEdge = x + cx;
        const newX = Math.max(bounds.minX, x - delta);
        return { x: newX, y, cx: Math.max(cx, rightEdge - newX), cy };
      }
      if (algn === 'ctr') {
        const half = Math.round(delta / 2);
        const newX = Math.max(bounds.minX, x - half);
        const newCx = Math.min(bounds.maxRight - newX, cx + delta);
        return { x: newX, y, cx: Math.max(cx, newCx), cy };
      }
      const newCx = Math.min(bounds.maxRight - x, cx + delta);
      return { x, y, cx: Math.max(cx, newCx), cy };
    });
  }

  return updated;
}

function boxHeightPoints(xml: string): number {
  return (readShapeBox(xml)?.cy ?? 0) / 127; // EMU → hundredths of a point
}

function calibrateParagraphLineSpacing(paraXml: string, availableHeight: number): string {
  const spcMatch = /<a:lnSpc>\s*<a:spcPts\s+val="(\d+)"\s*\/>\s*<\/a:lnSpc>/u.exec(paraXml);
  if (!spcMatch) return paraXml;

  const spcVal = Number.parseInt(spcMatch[1] ?? '0', 10);
  if (!Number.isFinite(spcVal) || spcVal <= 0) return paraXml;

  let maxFontSize = 0;
  for (const match of paraXml.matchAll(/<a:rPr\b[^>]*\bsz="(\d+)"/gu)) {
    const sz = Number.parseInt(match[1] ?? '0', 10);
    if (sz > maxFontSize) maxFontSize = sz;
  }
  if (maxFontSize <= 0) return paraXml;

  let adjusted: number | undefined;
  if (spcVal < maxFontSize * 1.05) {
    // dom-to-pptx takes <a:spcPts> from the trailing inline unit (e.g. 11pt <em>亿</em>)
    // even when the leading number is 25–33pt, pushing tall glyphs above the box into card borders.
    // A mixed-size first line followed by another paragraph has room for
    // the larger run's ascent. Keep the compact fallback for small badges.
    adjusted = Math.round(maxFontSize * (availableHeight >= 1.75 * maxFontSize ? 1.35 : 1.12));
  } else if (spcVal > maxFontSize * 1.25) {
    adjusted = Math.max(Math.round(spcVal * 0.9), Math.round(maxFontSize * 1.15));
  }
  if (adjusted === undefined) return paraXml;

  return paraXml.replace(
    spcMatch[0],
    `<a:lnSpc><a:spcPts val="${adjusted}"/></a:lnSpc>`,
  );
}

function patchShapeBox(
  shapeXml: string,
  transform: (box: ShapeBox) => ShapeBox,
): string {
  const box = readShapeBox(shapeXml);
  if (!box) return shapeXml;
  const next = transform(box);

  return shapeXml.replace(
    XFRM_RE,
    `$1${next.x}$3${next.y}$5${next.cx}$7${next.cy}$9`,
  );
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

type BorderRect = {
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
  opacity: number;
};

/**
 * dom-to-pptx 对不均匀圆角边框（如 `.card.tR` 顶部 3px 粗红边 + 其余三边 1px 灰边）
 * 会生成带 `<clipPath>` 的 SVG，并将 `rx` 除以 2；WPS 渲染 SVG 时会忽略 `<clipPath>`，
 * 导致圆角卡片变成 90° 直角。这里改写为直接圆角 `<rect rx="...">` 与顶部圆角弧线
 * `<path>`，去掉 `<clipPath>` 并恢复真实圆角半径。
 */
export function postprocessBorderSvg(svg: string): string {
  if (!svg.includes('<clipPath')) return svg;

  const svgHeader =
    /<svg\b[^>]*\bwidth="([\d.]+)"[^>]*\bheight="([\d.]+)"[^>]*>/u.exec(svg);
  const clipMatch =
    /<clipPath\s+id="(clip_[^"]+)"[^>]*>\s*<rect\b[^>]*\bwidth="([\d.]+)"[^>]*\bheight="([\d.]+)"[^>]*\brx="([\d.]+)"[^>]*\bry="([\d.]+)"[^>]*\/>\s*<\/clipPath>/u.exec(
      svg,
    );
  if (!svgHeader || !clipMatch) return svg;

  const clipId = clipMatch[1]!;
  if (!svg.includes(`url(#${clipId})`)) return svg;

  const w = Number.parseFloat(svgHeader[1] ?? clipMatch[2] ?? '0');
  const h = Number.parseFloat(svgHeader[2] ?? clipMatch[3] ?? '0');
  const rawRx = Number.parseFloat(clipMatch[4] ?? '0');
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0 || rawRx <= 0) {
    return svg;
  }

  const groupMatch = new RegExp(
    `<g\\s+clip-path="url\\(#${escapeRegExp(clipId)}\\)">([\\s\\S]*?)<\\/g>`,
    'u',
  ).exec(svg);
  if (!groupMatch) return svg;

  const rects: BorderRect[] = [];
  for (const m of (groupMatch[1] ?? '').matchAll(
    /<rect\b[^>]*\bx="([\d.]+)"[^>]*\by="([\d.]+)"[^>]*\bwidth="([\d.]+)"[^>]*\bheight="([\d.]+)"[^>]*\bfill="([^"]+)"(?:[^>]*\bfill-opacity="([\d.]+)")?[^>]*\/>/gu,
  )) {
    rects.push({
      x: Number.parseFloat(m[1] ?? '0'),
      y: Number.parseFloat(m[2] ?? '0'),
      width: Number.parseFloat(m[3] ?? '0'),
      height: Number.parseFloat(m[4] ?? '0'),
      fill: m[5] ?? '#000000',
      opacity: m[6] !== undefined ? Number.parseFloat(m[6]) : 1,
    });
  }
  if (rects.length === 0) return svg;

  let top: { w: number; color: string; opacity: number } | undefined;
  let right: { w: number; color: string; opacity: number } | undefined;
  let bottom: { w: number; color: string; opacity: number } | undefined;
  let left: { w: number; color: string; opacity: number } | undefined;

  for (const r of rects) {
    if (r.x === 0 && r.y === 0 && Math.abs(r.width - w) < 0.5 && r.height < h / 2) {
      top = { w: r.height, color: r.fill, opacity: r.opacity };
    } else if (r.x > 0 && r.y === 0 && Math.abs(r.height - h) < 0.5 && r.width < w / 2) {
      right = { w: r.width, color: r.fill, opacity: r.opacity };
    } else if (r.x === 0 && r.y > 0 && Math.abs(r.width - w) < 0.5 && r.height < h / 2) {
      bottom = { w: r.height, color: r.fill, opacity: r.opacity };
    } else if (r.x === 0 && r.y === 0 && Math.abs(r.height - h) < 0.5 && r.width < w / 2) {
      left = { w: r.width, color: r.fill, opacity: r.opacity };
    }
  }

  const radius = Math.min(rawRx * 2, w / 2, h / 2);
  const shapes: string[] = [];

  if (
    top &&
    right &&
    bottom &&
    left &&
    Math.abs(left.w - right.w) < 0.1 &&
    Math.abs(left.w - bottom.w) < 0.1 &&
    left.color.toLowerCase() === right.color.toLowerCase() &&
    left.color.toLowerCase() === bottom.color.toLowerCase()
  ) {
    const bw = left.w;
    const inset = bw / 2;
    const innerR = Math.max(0, radius - inset);
    const op = left.opacity < 1 ? ` stroke-opacity="${left.opacity}"` : '';
    shapes.push(
      `<rect x="${inset}" y="${inset}" width="${Math.max(0, w - bw)}" height="${Math.max(0, h - bw)}" rx="${innerR}" ry="${innerR}" fill="none" stroke="${left.color}" stroke-width="${bw}"${op} />`,
    );

    const topDiffers =
      Math.abs(top.w - bw) >= 0.1 || top.color.toLowerCase() !== left.color.toLowerCase();
    if (topDiffers) {
      shapes.push(buildTopRoundedStrokePath(w, radius, top.w, top.color, top.opacity));
    }
  } else if (top && !right && !bottom && !left) {
    shapes.push(buildTopRoundedStrokePath(w, radius, top.w, top.color, top.opacity));
  } else {
    return svg;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${shapes.join('')}</svg>`;
}

function buildTopRoundedStrokePath(
  w: number,
  radius: number,
  strokeWidth: number,
  color: string,
  opacity: number,
): string {
  const half = strokeWidth / 2;
  const r = Math.max(0, Math.min(radius - half, w / 2 - half));
  const op = opacity < 1 ? ` stroke-opacity="${opacity}"` : '';
  const d =
    r > 0.1
      ? `M ${half} ${half + r} A ${r} ${r} 0 0 1 ${half + r} ${half} L ${w - half - r} ${half} A ${r} ${r} 0 0 1 ${w - half} ${half + r}`
      : `M 0 ${half} L ${w} ${half}`;
  return `<path d="${d}" fill="none" stroke="${color}" stroke-width="${strokeWidth}"${op} />`;
}
