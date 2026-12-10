import { readFile, writeFile } from 'node:fs/promises';
import type { Browser } from 'playwright';
import { launchChromium } from '../preflight/browser.js';

export type RasterizeSvgsOptions = {
  browser?: Browser;
};

export type RasterizeSvgsResult = {
  html: string;
  rasterized: number;
  /** 1-based slide index → per-table array of `<tr>` heights in EMU. */
  tableRowHeights: Record<number, number[][]>;
};

/**
 * Rasterizes inline `<svg>` elements inside `.slide` into 2x transparent PNG
 * `<img>` tags before `dom-to-pptx` runs.
 *
 * Why: `dom-to-pptx` serializes `<svg>` into `data:image/svg+xml` and draws it
 * onto an offscreen canvas where CJK font metrics / embedded styles frequently
 * fail or produce blank boxes, and assigns `<svg>` `zIndex: [0, -1]` behind
 * sibling card fills. Screenshotting each `<svg>` with Chromium guarantees
 * pixel-exact CJK charts, diagrams, and icons in exported PPTX.
 */
export async function rasterizeInlineSvgs(
  htmlPath: string,
  options: RasterizeSvgsOptions = {},
): Promise<RasterizeSvgsResult> {
  const html = await readFile(htmlPath, 'utf8');
  if (!/<svg\b/iu.test(html) && !/<t[dh]\b/iu.test(html)) {
    return { html, rasterized: 0, tableRowHeights: {} };
  }

  const ownedBrowser = options.browser ? undefined : await launchChromium();
  const browser = options.browser ?? ownedBrowser!;
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 2,
    });
    try {
      await page.setContent(html, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts?.ready);

      // Tag top-level visible SVGs inside .slide so we can screenshot each one cleanly,
      // and capture exact rendered <tr> heights (in EMU) for every table on each slide.
      const scan = await page.evaluate(() => {
        const EMU_PER_PX = 9525;
        const slides = Array.from(document.querySelectorAll('.slide'));
        const tableRowHeights: Record<number, number[][]> = {};
        const list: Array<{
          marker: string;
          width: number;
          height: number;
          overlayMode: 'none' | 'table' | 'inline-text';
          parentFontSize: number;
          slideIndex: number;
          left: number;
          top: number;
        }> = [];
        let seq = 0;

        const hasNonEmptyDirectText = (el: HTMLElement | null): boolean => {
          if (!el) return false;
          return Array.from(el.childNodes).some(
            (n) => n.nodeType === Node.TEXT_NODE && (n.nodeValue ?? '').trim().length > 0,
          );
        };

        const isMixedTextContainer = (svgEl: SVGElement): boolean => {
          const parent = svgEl.parentElement;
          if (!parent || parent.classList.contains('slide')) return false;
          const parentCs = window.getComputedStyle(parent);
          const parentIsFlexOrGrid =
            parentCs.display.includes('flex') || parentCs.display.includes('grid');
          if (!parentIsFlexOrGrid && hasNonEmptyDirectText(parent)) return true;

          // Common pattern: <p>图例：<span style="display:inline-flex"><svg/></span> 完整支持</p>
          if (parent.tagName.toUpperCase() === 'SPAN' && parent.parentElement) {
            const grand = parent.parentElement;
            if (!grand.classList.contains('slide')) {
              const grandCs = window.getComputedStyle(grand);
              if (
                !grandCs.display.includes('flex') &&
                !grandCs.display.includes('grid') &&
                hasNonEmptyDirectText(grand)
              ) {
                return true;
              }
            }
          }
          return false;
        };

        slides.forEach((slide, slideIndex) => {
          const tables = Array.from(slide.querySelectorAll('table'));
          if (tables.length > 0) {
            tableRowHeights[slideIndex + 1] = tables.map((tbl) =>
              Array.from(tbl.querySelectorAll('tr')).map((tr) =>
                Math.max(0, Math.round(tr.getBoundingClientRect().height * EMU_PER_PX)),
              ),
            );
          }

          const slideRect = slide.getBoundingClientRect();
          for (const svg of Array.from(slide.querySelectorAll('svg'))) {
            if (svg.parentElement?.closest('svg')) continue;
            const cs = window.getComputedStyle(svg);
            if (cs.display === 'none' || cs.visibility === 'hidden') continue;
            const rect = svg.getBoundingClientRect();
            if (rect.width < 2 || rect.height < 2) continue;
            const marker = `svg-${seq++}`;
            svg.setAttribute('data-ppt-svg-target', marker);
            const inTableCell = Boolean(svg.closest('td, th'));
            const overlayMode: 'none' | 'table' | 'inline-text' = inTableCell
              ? 'table'
              : isMixedTextContainer(svg)
                ? 'inline-text'
                : 'none';
            const fontSource =
              svg.parentElement?.tagName.toUpperCase() === 'SPAN' &&
              svg.parentElement.parentElement
                ? svg.parentElement.parentElement
                : svg.parentElement;
            const parentFontSize =
              Number.parseFloat(window.getComputedStyle(fontSource || svg).fontSize) || 12;
            list.push({
              marker,
              width: rect.width,
              height: rect.height,
              overlayMode,
              parentFontSize,
              slideIndex,
              left: rect.left - slideRect.left,
              top: rect.top - slideRect.top,
            });
          }

          // Rasterize non-CJK rounded pills inside table cells (e.g. -0.12% ▼)
          // because dom-to-pptx strips inline border-radius inside <td>/<th>.
          // CJK badges stay native text so cjkCoverage remains 1.0.
          for (const el of Array.from(slide.querySelectorAll<HTMLElement>('td *, th *'))) {
            if (el.closest('[data-ppt-svg-target], svg')) continue;
            if (el.querySelector('svg, img, [data-ppt-svg-target]')) continue;
            const cs = window.getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden') continue;
            const bg = cs.backgroundColor;
            if (!bg || bg === 'transparent' || /rgba?\([^)]*,\s*0(?:\.0+)?\s*\)/u.test(bg)) {
              continue;
            }
            const maxRadius = Math.max(
              Number.parseFloat(cs.borderTopLeftRadius) || 0,
              Number.parseFloat(cs.borderTopRightRadius) || 0,
              Number.parseFloat(cs.borderBottomRightRadius) || 0,
              Number.parseFloat(cs.borderBottomLeftRadius) || 0,
            );
            if (maxRadius < 4) continue;
            const text = (el.textContent ?? '').trim();
            if (!text || /[\u4e00-\u9fff]/u.test(text)) continue;
            const cell = el.closest('td, th');
            if (!cell) continue;
            const rect = el.getBoundingClientRect();
            const cellRect = cell.getBoundingClientRect();
            if (rect.width < 16 || rect.height < 14 || rect.width > cellRect.width * 0.95) {
              continue;
            }
            const marker = `pill-${seq++}`;
            el.setAttribute('data-ppt-svg-target', marker);
            const parentFontSize =
              Number.parseFloat(window.getComputedStyle(el.parentElement || el).fontSize) || 12;
            list.push({
              marker,
              width: rect.width,
              height: rect.height,
              overlayMode: 'table',
              parentFontSize,
              slideIndex,
              left: rect.left - slideRect.left,
              top: rect.top - slideRect.top,
            });
          }
        });
        return { targets: list, tableRowHeights };
      });

      const { targets, tableRowHeights } = scan;
      if (targets.length === 0) {
        return { html, rasterized: 0, tableRowHeights };
      }

      const replacements: Array<{
        marker: string;
        dataUrl: string;
        width: number;
        height: number;
        overlayMode: 'none' | 'table' | 'inline-text';
        parentFontSize: number;
        slideIndex: number;
        left: number;
        top: number;
      }> = [];
      for (const target of targets) {
        const locator = page.locator(`[data-ppt-svg-target="${target.marker}"]`);
        const pngBuf = await locator.screenshot({ type: 'png', omitBackground: true });
        replacements.push({
          ...target,
          dataUrl: `data:image/png;base64,${pngBuf.toString('base64')}`,
        });
      }

      await page.evaluate((items) => {
        const slides = Array.from(document.querySelectorAll<HTMLElement>('.slide'));
        const pendingInlineOverlays: Array<{
          img: HTMLImageElement;
          spacer: HTMLSpanElement;
          item: (typeof items)[number];
        }> = [];

        for (const item of items) {
          const svg = document.querySelector(`[data-ppt-svg-target="${item.marker}"]`);
          if (!svg || !svg.parentNode) continue;
          const img = document.createElement('img');
          img.src = item.dataUrl;
          img.setAttribute('data-ppt-rasterized-svg', '1');
          img.style.width = `${item.width}px`;
          img.style.height = `${item.height}px`;
          img.style.display = 'block';

          if (item.overlayMode !== 'none' && slides[item.slideIndex]) {
            const slideEl = slides[item.slideIndex]!;
            if (window.getComputedStyle(slideEl).position === 'static') {
              slideEl.style.position = 'relative';
            }
            const spacer = document.createElement('span');
            spacer.setAttribute('data-ppt-svg-spacer', '1');
            if (item.overlayMode === 'inline-text') {
              const enCount = Math.max(
                2,
                Math.round((item.width + 3) / (item.parentFontSize * 0.5)),
              );
              spacer.textContent = '\u2002'.repeat(enCount);
            } else {
              spacer.style.display = 'inline-block';
              spacer.style.width = `${item.width}px`;
              spacer.style.height = `${item.height}px`;
              spacer.style.verticalAlign = 'middle';
            }
            svg.parentNode.replaceChild(spacer, svg);

            img.setAttribute('data-ppt-svg-overlay', '1');
            img.style.position = 'absolute';
            img.style.margin = '0';
            img.style.padding = '0';
            img.style.border = '0';
            img.style.zIndex = '20';
            img.style.pointerEvents = 'none';

            if (item.overlayMode === 'inline-text') {
              pendingInlineOverlays.push({ img, spacer, item });
            } else {
              img.style.left = `${item.left}px`;
              img.style.top = `${item.top}px`;
              slideEl.appendChild(img);
            }
          } else {
            img.style.flexShrink = '0';
            svg.parentNode.replaceChild(img, svg);
          }
        }

        // Measure inline-text spacers after all replacements so shifted text positions match.
        for (const { img, spacer, item } of pendingInlineOverlays) {
          const slideEl = slides[item.slideIndex]!;
          const slideRect = slideEl.getBoundingClientRect();
          const spacerRect = spacer.getBoundingClientRect();
          const left = spacerRect.left - slideRect.left + (spacerRect.width - item.width) / 2;
          const top = spacerRect.top - slideRect.top + (spacerRect.height - item.height) / 2;
          img.style.left = `${left}px`;
          img.style.top = `${top}px`;
          slideEl.appendChild(img);
        }
      }, replacements);

      const patched = await page.content();
      await writeFile(htmlPath, patched, 'utf8');
      return { html: patched, rasterized: replacements.length, tableRowHeights };
    } finally {
      await page.close();
    }
  } finally {
    await ownedBrowser?.close();
  }
}
