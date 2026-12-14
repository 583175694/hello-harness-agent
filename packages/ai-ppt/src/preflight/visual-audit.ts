import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Browser } from 'playwright';
import type { ExportReportCheck } from '../types.js';
import { launchChromium } from './browser.js';

export type VisualAuditIssue = {
  slideIndex: number;
  code:
    | 'slide_overflow'
    | 'canvas_clipping'
    | 'sibling_overlap'
    | 'near_empty_slide'
    | 'broken_image';
  level: 'error' | 'warn';
  message: string;
};

export type VisualLayoutAuditResult = {
  passed: boolean;
  slideCount: number;
  issues: VisualAuditIssue[];
  checks: ExportReportCheck[];
  contactSheetPath?: string;
};

export type VisualLayoutAuditOptions = {
  browser?: Browser;
  contactSheetPath?: string;
};

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export async function runVisualLayoutAudit(
  html: string,
  options: VisualLayoutAuditOptions = {},
): Promise<VisualLayoutAuditResult> {
  const ownBrowser = !options.browser;
  const browser = options.browser ?? (await launchChromium());
  try {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 720 },
      deviceScaleFactor: 1,
    });
    await page.setContent(html, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts?.ready);

    const rawAudit = await page.evaluate(() => {
      const slides = Array.from(document.querySelectorAll('.slide'));
      const issues: Array<{
        slideIndex: number;
        code:
          | 'slide_overflow'
          | 'canvas_clipping'
          | 'sibling_overlap'
          | 'near_empty_slide'
          | 'broken_image';
        level: 'error' | 'warn';
        message: string;
      }> = [];

      slides.forEach((slide, idx) => {
        const slideNum = idx + 1;
        const slideRect = slide.getBoundingClientRect();

        // 1. Overflow check on .slide and any overflow:hidden containers inside
        const candidates = [slide, ...Array.from(slide.querySelectorAll('*'))];
        for (const el of candidates) {
          if (el.closest('svg')) continue;
          const style = getComputedStyle(el);
          const isSlide = el === slide;
          const isHidden =
            style.overflow === 'hidden' ||
            style.overflowY === 'hidden' ||
            style.overflowX === 'hidden';
          if (!isSlide && !isHidden) continue;
          const overH = el.scrollHeight > el.clientHeight + 4;
          const overW = el.scrollWidth > el.clientWidth + 4;
          if (overH || overW) {
            const cls = (el as HTMLElement).className
              ? `.${String((el as HTMLElement).className).trim().split(/\s+/)[0]}`
              : el.tagName.toLowerCase();
            issues.push({
              slideIndex: slideNum,
              code: 'slide_overflow',
              level: 'error',
              message: `Slide ${slideNum} (${cls}) overflows container (${el.scrollWidth}x${el.scrollHeight} > ${el.clientWidth}x${el.clientHeight})`,
            });
            break;
          }
        }

        // 2. Canvas boundary clipping check for visible leaf/card/svg blocks
        const leafElements = Array.from(slide.querySelectorAll('h1,h2,h3,p,table,svg,.slide-footer'));
        for (const el of leafElements) {
          if (el.closest('svg') && el.tagName.toLowerCase() !== 'svg') continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (
            r.right > slideRect.right + 8 ||
            r.bottom > slideRect.bottom + 8 ||
            r.left < slideRect.left - 8 ||
            r.top < slideRect.top - 8
          ) {
            issues.push({
              slideIndex: slideNum,
              code: 'canvas_clipping',
              level: 'error',
              message: `Slide ${slideNum} element <${el.tagName.toLowerCase()}> extends beyond 1280x720 canvas`,
            });
            break;
          }
        }

        // 3. Severe sibling overlap check inside .slide-body or top-level direct children
        const body = slide.querySelector('.slide-body') ?? slide;
        const siblings = Array.from(body.children).filter((child) => {
          if (child.getAttribute('data-ppt-bg') === 'true') return false;
          const st = getComputedStyle(child);
          if (st.display === 'none' || st.visibility === 'hidden') return false;
          if (
            st.position === 'absolute' &&
            (child.tagName === 'IMG' || (child.textContent ?? '').trim().length === 0)
          ) {
            return false;
          }
          const r = child.getBoundingClientRect();
          return r.width > 12 && r.height > 12;
        });
        let overlapDetected = false;
        for (let i = 0; i < siblings.length && !overlapDetected; i++) {
          const a = siblings[i]!.getBoundingClientRect();
          for (let j = i + 1; j < siblings.length; j++) {
            const b = siblings[j]!.getBoundingClientRect();
            const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
            const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
            const interArea = ix * iy;
            const minArea = Math.min(a.width * a.height, b.width * b.height);
            if (minArea > 0 && interArea / minArea > 0.25) {
              issues.push({
                slideIndex: slideNum,
                code: 'sibling_overlap',
                level: 'error',
                message: `Slide ${slideNum} has overlapping content blocks (${Math.round((interArea / minArea) * 100)}% overlap)`,
              });
              overlapDetected = true;
              break;
            }
          }
        }

        // 4. Near-empty slide warning
        const textLen = (slide.textContent ?? '').replace(/\s+/g, '').length;
        const hasVisual = Boolean(slide.querySelector('svg, table, img'));
        if (textLen < 10 && !hasVisual) {
          issues.push({
            slideIndex: slideNum,
            code: 'near_empty_slide',
            level: 'warn',
            message: `Slide ${slideNum} appears nearly empty`,
          });
        }

        // 5. Broken image check
        const slideImages = Array.from(slide.querySelectorAll('img'));
        for (const img of slideImages) {
          const st = getComputedStyle(img);
          if (st.display === 'none' || st.visibility === 'hidden') continue;
          if (!img.complete || img.naturalWidth === 0) {
            const srcHint = (img.getAttribute('src') ?? 'unknown').slice(0, 60);
            issues.push({
              slideIndex: slideNum,
              code: 'broken_image',
              level: 'error',
              message: `Slide ${slideNum} has a broken image (${srcHint})`,
            });
            break;
          }
        }
      });

      return { slideCount: slides.length, issues };
    });

    let contactSheetPath: string | undefined;
    if (options.contactSheetPath && rawAudit.slideCount > 0) {
      const thumbs: string[] = [];
      const slideLocators = page.locator('.slide');
      for (let i = 0; i < rawAudit.slideCount; i++) {
        const buf = await slideLocators.nth(i).screenshot({ type: 'png' });
        thumbs.push(buf.toString('base64'));
      }
      const gridPage = await browser.newPage({
        viewport: { width: 1360, height: 900 },
        deviceScaleFactor: 1,
      });
      const cardsHtml = thumbs
        .map(
          (b64, idx) =>
            `<div class="card"><div class="lbl">Slide ${String(idx + 1).padStart(2, '0')}</div><img src="data:image/png;base64,${b64}" /></div>`,
        )
        .join('');
      await gridPage.setContent(
        `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
          *{box-sizing:border-box;margin:0;padding:0}
          body{background:#0f172a;padding:24px;font-family:sans-serif}
          .grid{display:grid;grid-template-columns:repeat(2,640px);gap:20px;justify-content:center}
          .card{background:#1e293b;border:1px solid #334155;border-radius:8px;overflow:hidden}
          .lbl{padding:6px 12px;color:#e2e8f0;font-size:13px;font-weight:700;background:#0f172a}
          img{width:640px;height:360px;display:block}
        </style></head><body><div class="grid">${cardsHtml}</div></body></html>`,
        { waitUntil: 'load' },
      );
      await mkdir(dirname(options.contactSheetPath), { recursive: true });
      const sheetBuf = await gridPage.locator('.grid').screenshot({ type: 'png' });
      await writeFile(options.contactSheetPath, sheetBuf);
      await gridPage.close();
      contactSheetPath = options.contactSheetPath;
    }

    await page.close();

    const errorIssues = rawAudit.issues.filter((i) => i.level === 'error');
    const checks: ExportReportCheck[] = [
      {
        code: 'visual_layout_audit',
        level: 'error',
        passed: errorIssues.length === 0,
        value: errorIssues.length,
        threshold: 0,
        detail:
          errorIssues.length > 0
            ? errorIssues.map((i) => i.message).join('; ')
            : undefined,
      },
    ];

    return {
      passed: errorIssues.length === 0,
      slideCount: rawAudit.slideCount,
      issues: rawAudit.issues,
      checks,
      contactSheetPath,
    };
  } finally {
    if (ownBrowser) {
      await browser.close();
    }
  }
}
