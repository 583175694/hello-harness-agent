import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { materializeCompositeBorders } from '../src/export/composite-borders.js';
import { applyDomCompatFixes } from '../src/export/dom-compat-fixes.js';
import { applySingleLineFixes } from '../src/export/text-fit-fixes.js';
import { rasterizeInlineSvgs } from '../src/export/rasterize-svgs.js';
import { chromiumExecutablePath } from '../src/preflight/browser.js';

const hasBrowser = Boolean(chromiumExecutablePath());

// Allow for Chromium startup under parallel CI load.
describe.skipIf(!hasBrowser)('DOM export preprocessors', { timeout: 15_000 }, () => {
  async function writeTempHtml(html: string): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ai-ppt-dom-pre-'));
    const path = join(dir, 'deck.html');
    await writeFile(path, html, 'utf8');
    return path;
  }

  it('materializes border-left on a filled callout while leaving 4-sided rounded cards and tables intact', async () => {
    const htmlPath = await writeTempHtml(`<!doctype html>
<html><head><style>
  .slide { width: 1280px; height: 720px; overflow: hidden; }
  .callout { background: #fdf6ec; border-left: 4px solid #c99a3e; padding: 14px 18px; font-size: 14px; }
  .card { background: #fff; border: 1px solid #f0e0c8; border-top: 3px solid #b3261e; border-radius: 10px; padding: 10px 12px; }
  table td { background: #f8f9fa; border-bottom: 1px solid #ddd; padding: 8px; }
</style></head>
<body><section class="slide">
  <div class="callout"><strong>老师的定性：</strong>今天是不及格的。</div>
  <div class="card"><div class="ct">为什么现在必须建</div><div class="cx">四边带圆角的卡片。</div></div>
  <table><tr><td>单元格</td></tr></table>
</section></body></html>`);

    const result = await materializeCompositeBorders(htmlPath);

    expect(result.materialized).toBe(1);
    expect(result.html).toContain('data-ppt-border-bar="left"');
    expect(result.html).toContain('data-ppt-border-content');
    expect(result.html).toContain('padding-left: 22px');
    expect(result.html).not.toMatch(/class="card"[^>]*data-ppt-border-materialized/u);
  });

  it('flattens inline rounded pills inside paragraphs, preserves leading circle badges, adds table block breaks, and converts bar <i> into <span>', async () => {
    const htmlPath = await writeTempHtml(`<!doctype html>
<html><head><style>
  .slide { width: 1280px; height: 720px; overflow: hidden; }
  .cx { width: 320px; font-size: 12px; line-height: 1.6; }
  .pill { display: inline-block; background: #fdecea; color: #b3261e; border-radius: 999px; padding: 2px 9px; }
  .tick { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; border-radius: 50%; background: #a16207; color: #fff; font-size: 10px; margin-right: 6px; }
  td s { display: block; text-decoration: none; font-size: 10px; }
  .bars { display: flex; align-items: flex-end; gap: 16px; height: 88px; }
  .bars div { flex: 1; text-align: center; }
  .bars i { display: block; width: 38px; margin: 0 auto; border-radius: 6px 6px 0 0; background: linear-gradient(180deg,#e8752f,#c2410c); }
</style></head>
<body><section class="slide">
  <div class="cx">补缴 <b>3.36 亿元</b>。<span class="pill">2026.09 公告</span></div>
  <div class="cx"><span class="tick">1</span>业务调研：走访研发。<br><span class="tick">2</span>流程口径：立项要素。</div>
  <table><tr><td>立项申请<s>启动前后一周</s></td></tr></table>
  <div class="bars"><div><i style="height:32px"></i><u>2024 市局</u></div></div>
  <i class="fa fa-check"></i>
</section></body></html>`);

    const result = await applyDomCompatFixes(htmlPath);

    expect(result.expandedBadgeRows).toBe(1);
    expect(result.flattenedPills).toBe(1);
    expect(result.insertedTableBreaks).toBe(1);
    expect(result.replacedIconBars).toBe(1);
    expect(result.html).toContain('data-ppt-badge-row');
    expect(result.html).toMatch(/class="tick"[^>]*border-radius:\s*50%/u);
    expect(result.html).toMatch(/class="pill"[^>]*border-radius:\s*0px/u);
    expect(result.html).toContain('立项申请<br>');
    expect(result.html).toMatch(/<figure data-ppt-bar-box="" style="[^"]*height:\s*32px/u);
    expect(result.html).toContain('<i class="fa fa-check"></i>');
  });

  it('applies nowrap to bordered transparent badges, long single-line footers/bullets, and right-aligns flex trailing labels', async () => {
    const htmlPath = await writeTempHtml(`<!doctype html>
<html><head><style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  .slide { width: 1280px; height: 720px; overflow: hidden; padding: 48px; }
  .badge { display: inline-block; border: 1px solid #666; padding: 8px 16px; font-size: 13px; }
  .row { display: flex; justify-content: space-between; width: 1184px; }
  .right-label { font-size: 13px; color: #888; }
  .footer { font-size: 12px; color: #888; margin-top: 12px; }
  .para { width: 220px; font-size: 14px; line-height: 1.6; }
</style></head>
<body><section class="slide">
  <div class="badge">12 页 · 指数 / 板块 / 个股</div>
  <div class="row">
    <span class="left-label">01 指数：涨了 0.27%，为什么体感这么差</span>
    <span class="right-label">为什么走势这么差</span>
  </div>
  <div class="footer">来源：上海证券报、证券时报、财联社、第一财经、每日经济新闻、Wind 整理，数据截至收盘。</div>
  <p class="para">美国国会与英伟达董事会的调查仍在继续，回归之后只管研发与技术。</p>
</section></body></html>`);

    const result = await applySingleLineFixes(htmlPath);

    expect(result.adjusted).toBeGreaterThanOrEqual(3);
    expect(result.html).toMatch(/class="badge"[^>]*white-space:\s*nowrap/u);
    expect(result.html).toMatch(/class="right-label"[^>]*white-space:\s*nowrap/u);
    expect(result.html).toMatch(/class="right-label"[^>]*text-align:\s*right/u);
    expect(result.html).toMatch(/class="footer"[^>]*white-space:\s*nowrap/u);
    expect(result.html).not.toMatch(/class="para"[^>]*white-space:\s*nowrap/u);
  });

  it('keeps mixed-size KPI numbers and icon-prefixed headers on a single line, and rasterizes inline SVGs to PNG', async () => {
    const htmlPath = await writeTempHtml(`<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      .slide { width: 1280px; height: 720px; overflow: hidden; font-family: "Noto Sans CJK SC", sans-serif; }
      .n { font-size: 32px; font-weight: 700; width: 90px; }
      .n span { font-size: 14px; }
      .brand { display: flex; align-items: center; gap: 8px; font-size: 10px; width: 160px; }
      .bar { width: 20px; height: 3px; background: #C85A17; display: inline-block; }
    </style></head><body><section class="slide">
      <div class="brand"><span class="bar"></span>2026 AI 应用年度观察</div>
      <div class="n">7<span>亿+</span></div>
      <svg width="240" height="120" xmlns="http://www.w3.org/2000/svg"><rect x="10" y="10" width="200" height="80" fill="#C85A17"/></svg>
    </section></body></html>`);

    const fit = await applySingleLineFixes(htmlPath);
    expect(fit.html).toMatch(/class="n"[^>]*white-space:\s*nowrap/u);
    expect(fit.html).toMatch(/class="brand"[^>]*white-space:\s*nowrap/u);

    const rast = await rasterizeInlineSvgs(htmlPath);
    expect(rast.rasterized).toBe(1);
    expect(rast.html).toContain('data-ppt-rasterized-svg="1"');
    expect(rast.html).toContain('src="data:image/png;base64,');
    expect(rast.html).not.toContain('<svg');
  });

  it('wraps inline-text-only display:flex takeaway bars into a single unified text container', async () => {
    const htmlPath = await writeTempHtml(`<!DOCTYPE html><html><head><style>
        .slide { width: 1280px; height: 720px; position: relative; }
        .take { display: flex; align-items: center; padding: 12px 18px; }
      </style></head><body><section class="slide">
        <div class="take"><b>核心结论：</b>企业级平台必须在<b>Q3</b>完成全量切换。</div>
      </section></body></html>`);

    const compat = await applyDomCompatFixes(htmlPath);
    expect(compat.wrappedFlexTextContainers).toBe(1);
    expect(compat.html).toContain('data-ppt-flex-text');
    expect(compat.html).toContain('<b>核心结论：</b>');
  });

  it('floats table-cell and mixed-text inline SVGs as slide-level 2x PNG overlays with spacers', async () => {
    const htmlPath = await writeTempHtml(`<!DOCTYPE html><html><head><style>
        .slide { width: 1280px; height: 720px; position: relative; }
      </style></head><body><section class="slide">
        <table><tr>
          <td><svg width="18" height="18" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9" fill="#16A34A"/><polyline points="6 10.5 9 13.5 14.5 7.5" stroke="#fff"/></svg></td>
          <td><div><svg width="136" height="18" viewBox="0 0 136 18"><rect x="0" y="5" width="90" height="8" rx="4" fill="#E2E8F0"/><rect x="0" y="5" width="57.6" height="8" rx="4" fill="#14533C"/><text x="98" y="13" fill="#14221C">64%</text></svg></div></td>
        </tr></table>
        <p>图例：<span style="display:inline-flex"><svg width="14" height="14" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9" fill="#16A34A"/></svg></span> 完整支持</p>
      </section></body></html>`);

    const rast = await rasterizeInlineSvgs(htmlPath);
    expect(rast.rasterized).toBe(3);
    expect(rast.html).not.toContain('<svg');
    expect((rast.html.match(/data-ppt-svg-overlay="1"/g) ?? []).length).toBe(3);
    expect((rast.html.match(/data-ppt-svg-spacer="1"/g) ?? []).length).toBe(3);
    expect(rast.html).toContain('\u2002');
    expect(rast.tableRowHeights[1]?.[0]?.[0]).toBeGreaterThan(0);
    expect(rast.html).toContain('position: absolute');
  });

  it('rasterizes non-CJK rounded pills in table cells while keeping CJK badges as native text', async () => {
    const htmlPath = await writeTempHtml(`<!DOCTYPE html><html><head><style>
        .slide { width: 1280px; height: 720px; position: relative; }
        table { width: 800px; border-collapse: collapse; }
        .pill { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 13px; }
        .neg { background: #FEE2E2; color: #DC2626; }
        .cjk { background: #FEF3C7; color: #D97706; }
      </style></head><body><section class="slide">
        <table><tr>
          <td>上证综指</td>
          <td><span class="pill neg">-0.12% ▼</span></td>
          <td><span class="pill cjk">极高</span></td>
        </tr></table>
      </section></body></html>`);

    const rast = await rasterizeInlineSvgs(htmlPath);
    expect(rast.rasterized).toBe(1);
    expect((rast.html.match(/data-ppt-svg-overlay="1"/g) ?? []).length).toBe(1);
    expect((rast.html.match(/data-ppt-svg-spacer="1"/g) ?? []).length).toBe(1);
    expect(rast.html).not.toContain('-0.12% ▼');
    expect(rast.html).toContain('极高');
    expect(rast.tableRowHeights[1]?.[0]?.[0]).toBeGreaterThan(0);
  });
});

it.skipIf(!hasBrowser)(
  'preserves measured CJK breaks without flattening rich text',
  async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'ai-ppt-lines-')), 'deck.html');
    await writeFile(
      path,
      '<style>p{font-size:20px;width:85px}</style><section class="slide"><p>本季度收入稳步增长中</p><p><b>不能拆分富文本</b></p></section>',
    );
    const { html } = await applySingleLineFixes(path);
    expect(html).toContain('<br>');
    expect(html.replaceAll('<br>', '')).toContain('本季度收入稳步增长中');
    expect(html).toContain('<b>不能拆分富文本</b>');
  },
  15000,
);

it.skipIf(!hasBrowser)(
  'does not collapse overlapping CJK line boxes on a balanced title',
  async () => {
    const path = join(await mkdtemp(join(tmpdir(), 'ai-ppt-title-')), 'deck.html');
    await writeFile(
      path,
      '<meta charset="utf-8"><section class="slide"><h1 style="font: bold 62px/1.1 Noto Sans CJK SC;width:510px;text-wrap:balance">谷仓烘焙三季度经营复盘</h1></section>',
    );
    const { html } = await applySingleLineFixes(path);
    expect(html).toContain('<br>');
    expect(html).not.toContain('nowrap');
    expect(html.replaceAll('<br>', '')).toContain('谷仓烘焙三季度经营复盘');
  },
  15000,
);

it.skipIf(!hasBrowser)(
  'identifies a footer collision even when all text fits the slide',
  async () => {
    const { runF1OverflowChecks } = await import('../src/preflight/f1-overflow.js');
    const result = await runF1OverflowChecks(
      '<body class="study"><section class="slide"></section><section class="slide" data-layout="table" style="position:relative;height:720px"><main class="slide-body"><p style="position:absolute;top:640px">数据</p></main><footer style="position:absolute;top:650px">来源</footer></section></body>',
    );
    expect(result.details.join(' ')).toContain('第2页 table 正文与页脚区域重叠');
  },
  15000,
);
