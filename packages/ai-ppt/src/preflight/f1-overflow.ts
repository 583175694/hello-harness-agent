import type { Browser } from 'playwright';
import type { ExportReportCheck } from '../types.js';
import { launchChromium } from './browser.js';

const OVERFLOW_SELECTORS = [
  '.slide',
  '.slide-body',
  '.slide-header',
  '.three-col',
  '.col-card',
  '.col-body',
  '.table-wrap',
  '.data-table',
  '.agenda-list',
  '.conclusion-points',
  '.actions-list',
];

export type F1OverflowResult = {
  passed: boolean;
  overflowContainers: number;
  checks: ExportReportCheck[];
  details: string[];
};

export async function runF1OverflowChecks(
  html: string,
  options?: { browser?: Browser },
): Promise<F1OverflowResult> {
  const ownBrowser = !options?.browser;
  const browser = options?.browser ?? (await launchChromium());

  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.setContent(html, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);

    const overflows = await page.evaluate((selectors) => {
      const hits: string[] = [];
      const slides = Array.from(document.querySelectorAll<HTMLElement>('.slide'));
      const pageLabel = (node: Element) => {
        const slide = node.closest<HTMLElement>('.slide');
        return slide ? `第${slides.indexOf(slide) + 1}页 ${slide.dataset.layout || ''}` : '';
      };
      for (const selector of selectors) {
        for (const node of Array.from(document.querySelectorAll<HTMLElement>(selector))) {
          const sh = node.scrollHeight;
          const ch = node.clientHeight;
          const sw = node.scrollWidth;
          const cw = node.clientWidth;
          if (sh > ch + 2 || sw > cw + 2) {
            hits.push(`${pageLabel(node)} ${selector} scroll ${sh}x${sw} > client ${ch}x${cw}`);
          }
        }
      }
      for (const slide of slides) {
        // A footer collision can be entirely inside the canvas. Compare actual content,
        // not fixed-height wrappers or intentionally full-bleed photos.
        if (document.body.matches('.launch,.study,[data-ppt-style]')) {
          const footer = slide.querySelector(':scope > footer, .cover .meta, .cover-copy + .meta');
          if (
            footer?.textContent?.trim() &&
            (!footer.matches('.meta') ||
              footer.getBoundingClientRect().top >
                slide.getBoundingClientRect().top + slide.clientHeight / 2)
          ) {
            const top = footer.getBoundingClientRect().top;
            const blocks = slide.querySelectorAll(
              '.slide-body :is(h1,h2,h3,p,table,.line,.entry,.bar,.caption,.value,.kicker)',
            );
            if (
              Array.from(blocks).some(
                (el) => el.textContent?.trim() && el.getBoundingClientRect().bottom > top + 2,
              )
            ) {
              hits.push(`${pageLabel(slide)} 正文与页脚区域重叠，请精简正文或拆页`);
            }
          }
        }
        const rect = slide.getBoundingClientRect();
        for (const child of Array.from(slide.querySelectorAll<HTMLElement>('*'))) {
          const childRect = child.getBoundingClientRect();
          if (
            childRect.bottom > rect.bottom + 2 ||
            childRect.right > rect.right + 2 ||
            childRect.top < rect.top - 2 ||
            childRect.left < rect.left - 2
          ) {
            hits.push(
              `${pageLabel(slide)} bbox overflow inside slide: ${child.tagName}.${(child.className || '').toString().slice(0, 40)}`,
            );
          }
        }
      }
      return hits;
    }, OVERFLOW_SELECTORS);

    await page.close();

    const overflowContainers = overflows.length;
    const passed = overflowContainers === 0;
    const checks: ExportReportCheck[] = [
      {
        code: 'overflow',
        level: 'error',
        passed,
        value: overflowContainers,
        threshold: 0,
      },
    ];

    return {
      passed,
      overflowContainers,
      checks,
      details: overflows,
    };
  } finally {
    if (ownBrowser) await browser.close();
  }
}
