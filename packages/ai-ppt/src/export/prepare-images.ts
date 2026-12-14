import { readFile, writeFile } from 'node:fs/promises';
import type { Browser } from 'playwright';
import { launchChromium } from '../preflight/browser.js';

export type PrepareImagesOptions = {
  browser?: Browser;
};

export type PrepareImagesResult = {
  html: string;
  processedCount: number;
  brokenImages: string[];
};

const MAX_TARGET_PX = 1600;

/**
 * Pre-crops `object-fit: cover` images and downscales oversized photos in `.slide`
 * to match their rendered DOM box before `dom-to-pptx` runs, then sets
 * `object-fit: fill` so PowerPoint / WPS never stretches or bloats exported PPTX files.
 */
export async function prepareImagesForPptx(
  htmlPath: string,
  options: PrepareImagesOptions = {},
): Promise<PrepareImagesResult> {
  const html = await readFile(htmlPath, 'utf8');
  if (!/<img\b/iu.test(html)) {
    return { html, processedCount: 0, brokenImages: [] };
  }

  const ownedBrowser = options.browser ? undefined : await launchChromium();
  const browser = options.browser ?? ownedBrowser!;
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
    });
    try {
      await page.setContent(html, { waitUntil: 'load' });
      await page.evaluate(() => document.fonts?.ready);

      const result = await page.evaluate(async (maxPx) => {
        const parsePos = (raw: string): [number, number] => {
          const parts = raw.trim().toLowerCase().split(/\s+/);
          const toRatio = (token: string | undefined, axis: 'x' | 'y'): number => {
            if (!token) return 0.5;
            if (token === 'left' || token === 'top') return 0;
            if (token === 'right' || token === 'bottom') return 1;
            if (token === 'center') return 0.5;
            if (token.endsWith('%')) {
              const n = Number.parseFloat(token);
              return Number.isFinite(n) ? Math.min(1, Math.max(0, n / 100)) : 0.5;
            }
            void axis;
            return 0.5;
          };
          return [toRatio(parts[0], 'x'), toRatio(parts[1] ?? parts[0], 'y')];
        };

        const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('.slide img'));
        let processedCount = 0;
        const brokenImages: string[] = [];

        for (const img of imgs) {
          const src = img.getAttribute('src') ?? '';
          if (!src || src.startsWith('data:image/svg+xml')) continue;

          const cs = window.getComputedStyle(img);
          if (cs.display === 'none' || cs.visibility === 'hidden') continue;

          if (!img.complete || img.naturalWidth === 0 || img.naturalHeight === 0) {
            brokenImages.push(src.slice(0, 80));
            continue;
          }

          const rect = img.getBoundingClientRect();
          if (rect.width < 4 || rect.height < 4) continue;

          const objectFit = cs.objectFit || 'fill';
          const needsCrop = objectFit === 'cover';
          const oversized =
            img.naturalWidth > rect.width * 2.2 ||
            img.naturalHeight > rect.height * 2.2 ||
            img.naturalWidth > maxPx ||
            img.naturalHeight > maxPx;

          if (!needsCrop && !oversized) continue;

          let targetW = Math.max(1, Math.round(rect.width * 2));
          let targetH = Math.max(1, Math.round(rect.height * 2));
          if (targetW > maxPx || targetH > maxPx) {
            const scale = maxPx / Math.max(targetW, targetH);
            targetW = Math.max(1, Math.round(targetW * scale));
            targetH = Math.max(1, Math.round(targetH * scale));
          }

          const canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          if (needsCrop) {
            const srcAspect = img.naturalWidth / img.naturalHeight;
            const dstAspect = targetW / targetH;
            let sx = 0;
            let sy = 0;
            let sw = img.naturalWidth;
            let sh = img.naturalHeight;
            const [posX, posY] = parsePos(cs.objectPosition || '50% 50%');

            if (srcAspect > dstAspect) {
              sw = img.naturalHeight * dstAspect;
              sx = Math.max(0, (img.naturalWidth - sw) * posX);
            } else if (srcAspect < dstAspect) {
              sh = img.naturalWidth / dstAspect;
              sy = Math.max(0, (img.naturalHeight - sh) * posY);
            }
            ctx.drawImage(img, sx, sy, sw, sh, 0, 0, targetW, targetH);
          } else {
            ctx.drawImage(img, 0, 0, targetW, targetH);
          }

          const usePng = src.startsWith('data:image/png') || src.startsWith('data:image/webp');
          const outUrl = usePng
            ? canvas.toDataURL('image/png')
            : canvas.toDataURL('image/jpeg', 0.86);

          img.setAttribute('src', outUrl);
          img.style.objectFit = 'fill';
          processedCount += 1;
        }

        const serialized =
          processedCount > 0 ? `<!DOCTYPE html>\n${document.documentElement.outerHTML}` : '';
        return { processedCount, brokenImages, serialized };
      }, MAX_TARGET_PX);

      if (result.processedCount > 0 && result.serialized) {
        await writeFile(htmlPath, result.serialized, 'utf8');
        return {
          html: result.serialized,
          processedCount: result.processedCount,
          brokenImages: result.brokenImages,
        };
      }

      return { html, processedCount: 0, brokenImages: result.brokenImages };
    } finally {
      await page.close();
    }
  } finally {
    if (ownedBrowser) {
      await ownedBrowser.close();
    }
  }
}
