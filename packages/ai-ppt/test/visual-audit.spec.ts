import { existsSync } from 'node:fs';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FONT_FAMILY, runVisualLayoutAudit } from '../src/index.js';

// Allow for Chromium startup under parallel CI load.
describe('runVisualLayoutAudit', { timeout: 15_000 }, () => {
  it('passes on a clean 1280x720 slide deck and writes a non-empty contact sheet PNG', async () => {
    const tempDir = await mkdtemp(join(tmpdir(), 'ppt-audit-'));
    const sheetPath = join(tempDir, 'contact-sheet.png');
    try {
      const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8" /><style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        .slide { width: 1280px; height: 720px; overflow: hidden; position: relative; padding: 48px 80px; font-family: ${FONT_FAMILY}; background: #fff; color: #111; }
        .title { font-size: 32px; font-weight: 700; margin-bottom: 24px; }
        .grid { display: flex; gap: 24px; }
        .card { flex: 1; padding: 20px; border: 1px solid #cbd5e1; border-radius: 8px; }
      </style></head><body>
        <section class="slide"><h1 class="title">第一页：核心结论</h1><div class="grid"><div class="card">指标一：+24%</div><div class="card">指标二：99.5%</div></div></section>
        <section class="slide"><h1 class="title">第二页：行动计划</h1><div class="grid"><div class="card">阶段一</div><div class="card">阶段二</div></div></section>
      </body></html>`;

      const result = await runVisualLayoutAudit(html, { contactSheetPath: sheetPath });
      expect(result.passed).toBe(true);
      expect(result.slideCount).toBe(2);
      expect(result.issues.filter((i) => i.level === 'error')).toEqual([]);
      expect(existsSync(sheetPath)).toBe(true);
      const info = await stat(sheetPath);
      expect(info.size).toBeGreaterThan(5_000);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  });

  it('detects slide overflow when content exceeds 1280x720', async () => {
    const longLines = Array.from({ length: 40 }, (_, i) => `<p style="font-size:24px;line-height:1.8;">第 ${i + 1} 行超长溢出测试内容</p>`).join('');
    const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8" /><style>
      .slide { width: 1280px; height: 720px; overflow: hidden; position: relative; font-family: ${FONT_FAMILY}; }
    </style></head><body><section class="slide">${longLines}</section></body></html>`;

    const result = await runVisualLayoutAudit(html);
    expect(result.passed).toBe(false);
    expect(result.issues.some((i) => i.code === 'slide_overflow' && i.slideIndex === 1)).toBe(true);
  });

  it('allows full-bleed background images with data-ppt-bg="true" and flags broken images', async () => {
    const valid1x1Png =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

    const okHtml = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8" /><style>
      * { box-sizing: border-box; margin: 0; padding: 0; }
      .slide { width: 1280px; height: 720px; overflow: hidden; position: relative; font-family: ${FONT_FAMILY}; color: #fff; }
    </style></head><body>
      <section class="slide">
        <img data-ppt-bg="true" src="${valid1x1Png}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0;" />
        <div data-ppt-bg="true" style="position:absolute;inset:0;background:linear-gradient(90deg,rgba(0,0,0,0.8),rgba(0,0,0,0.2));z-index:1;"></div>
        <div style="position:relative;z-index:2;padding:80px;"><h1 style="font-size:48px;">全屏带图封面</h1></div>
      </section>
    </body></html>`;

    const okResult = await runVisualLayoutAudit(okHtml);
    expect(okResult.passed).toBe(true);
    expect(okResult.issues.filter((i) => i.level === 'error')).toEqual([]);

    const brokenHtml = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8" /><style>
      .slide { width: 1280px; height: 720px; overflow: hidden; position: relative; font-family: ${FONT_FAMILY}; }
    </style></head><body>
      <section class="slide"><img src="data:image/png;base64,broken" style="width:300px;height:200px;" /><p>正文内容</p></section>
    </body></html>`;

    const brokenResult = await runVisualLayoutAudit(brokenHtml);
    expect(brokenResult.passed).toBe(false);
    expect(brokenResult.issues.some((i) => i.code === 'broken_image' && i.slideIndex === 1)).toBe(true);
  });
});
