import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, expect, it, vi } from 'vitest';
import { exportHtmlFileToPptx } from '../src/pipeline/export-html-file.js';
import { unpackToExportChecks } from '../src/verify/unpack-report.js';

describe('exportHtmlFileToPptx', () => {
  it('normalizes an existing HTML font stack before exporting', async () => {
    const outDir = await mkdtemp(join(tmpdir(), 'ai-ppt-html-'));
    const html = Buffer.from(
      '<html><style>' +
        '.slide{width:1280px;height:720px;overflow:hidden;font-family:"PingFang SC",sans-serif}' +
        '</style><div class="slide"><h1>标题</h1></div></html>',
    );
    const exportPptx = vi.fn().mockResolvedValue(Buffer.from('pptx'));

    await exportHtmlFileToPptx({
      html,
      fileName: 'deck.html',
      outDir,
      unpackScriptPath: '/does-not-exist/unpack.py',
      exportPptx,
    });

    expect(exportPptx).toHaveBeenCalledWith(join(outDir, 'conversion.html'));
    const written = await import('node:fs/promises').then((fs) =>
      fs.readFile(join(outDir, 'deck.html'), 'utf8'),
    );
    expect(written).toContain('Noto Sans CJK SC');
    expect(written).not.toContain('PingFang SC');
  });
});

describe('exportHtmlFileToPptx contract gate', () => {
  it('normalizes fonts before linting so legacy PingFang decks still export', async () => {
    const outDir = await mkdtemp(join(tmpdir(), 'ai-ppt-html-'));
    const html = Buffer.from(
      '<html><style>' +
        '.slide{width:1280px;height:720px;overflow:hidden;' +
        'font-family:"PingFang SC",sans-serif}</style>' +
        '<section class="slide"><h1>标题</h1></section></html>',
    );
    const exportPptx = vi.fn().mockResolvedValue(Buffer.from('pptx'));

    await exportHtmlFileToPptx({
      html,
      fileName: 'deck.html',
      outDir,
      unpackScriptPath: '/does-not-exist/unpack.py',
      exportPptx,
    });

    expect(exportPptx).toHaveBeenCalled();
  });

  it('rejects a non-conforming HTML before starting the browser exporter', async () => {
    const outDir = await mkdtemp(join(tmpdir(), 'ai-ppt-html-'));
    const html = Buffer.from(
      '<html><style>.slide{width:100%;font-family:"Noto Sans SC",sans-serif}</style>' +
        '<section class="slide"><h1>标题</h1></section></html>',
    );
    const exportPptx = vi.fn().mockResolvedValue(Buffer.from('pptx'));

    const result = await exportHtmlFileToPptx({
      html,
      fileName: 'deck.html',
      outDir,
      unpackScriptPath: '/does-not-exist/unpack.py',
      exportPptx,
    });

    expect(exportPptx).not.toHaveBeenCalled();
    expect(result.ok).toBe(false);
    expect(result.report.failureCode).toBe('html_contract_violation');
    expect(result.report.failureReason).toContain('1280x720');
  });

  it('counts only real slide roots when validating page count', async () => {
    const outDir = await mkdtemp(join(tmpdir(), 'ai-ppt-html-'));
    const html = Buffer.from(
      '<html><style>' +
        '.slide{width:1280px;height:720px;overflow:hidden}' +
        '</style><section class="slide"><header class="slide-header">t</header>' +
        '<div class="slide-body">b</div></section>' +
        '<section class="slide"><div class="slide-body">b</div></section></html>',
    );
    const exportPptx = vi.fn().mockResolvedValue(Buffer.from('pptx'));
    const result = await exportHtmlFileToPptx({
      html,
      fileName: 'deck.html',
      outDir,
      unpackScriptPath: '/does-not-exist/unpack.py',
      exportPptx,
    });
    expect(result.report.failureCode).not.toBe('html_contract_violation');
  });

  it('passes cjk_coverage when slides have no CJK text (undefined) and fails when 0', () => {
    const base = {
      slides: 2,
      tables: 0,
      runs: 10,
      blacklistedTypefaces: [],
      typefaces: { 'Noto Sans CJK SC': 10 },
      passed: true,
      failedChecks: [],
      raw: {},
    };
    const noCjk = unpackToExportChecks({ ...base, cjkCoverage: undefined }, 2).find(
      (check) => check.code === 'cjk_coverage',
    );
    const missingAllCjk = unpackToExportChecks({ ...base, cjkCoverage: 0 }, 2).find(
      (check) => check.code === 'cjk_coverage',
    );
    expect(noCjk?.passed).toBe(true);
    expect(missingAllCjk?.passed).toBe(false);
  });

  it('preserves inline SVG style attributes without injecting unescaped double quotes', async () => {
    const outDir = await mkdtemp(join(tmpdir(), 'ai-ppt-svg-style-'));
    const htmlWithSvg = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>
      .slide { width: 1280px; height: 720px; overflow: hidden; position: relative; font-family: PingFang SC, sans-serif; }
    </style></head><body><section class="slide">
      <h1>图表测试</h1>
      <svg width="200" height="100" style="font-family: &quot;Noto Sans CJK SC&quot;, sans-serif; display: block;"><rect width="100" height="50" fill="#C85A17"/></svg>
    </section></body></html>`;
    const result = await exportHtmlFileToPptx({
      html: Buffer.from(htmlWithSvg, 'utf8'),
      fileName: 'svg-style.pptx',
      outDir,
      unpackScriptPath: '/does-not-exist/unpack.py',
      exportPptx: async () => Buffer.from(''),
    });
    expect(result.html).toContain('<svg width="200" height="100" style="font-family: &quot;Noto Sans CJK SC&quot;, sans-serif; display: block;">');
    expect(result.html).toContain('font-family: "Noto Sans CJK SC", "Noto Sans SC", "Microsoft YaHei", sans-serif;');
  });
});

it('keeps the reviewed original intact if the converter mutates its working copy', async () => {
  const outDir = await mkdtemp(join(tmpdir(), 'ai-ppt-html-'));
  const html = Buffer.from('<style>.slide{width:1280px;height:720px;overflow:hidden}</style><div class="slide">预览</div>');
  const result = await exportHtmlFileToPptx({
    html, fileName: 'deck.html', outDir, unpackScriptPath: '/does-not-exist/unpack.py',
    visualAuditor: async () => ({ passed: true, checks: [], slideCount: 1, issues: [], contactSheetPath: 'sheet' }),
    visualCritic: async () => ({ skipped: true, reason: 'disabled' }),
    exportPptx: async path => { await writeFile(path, 'modified'); return Buffer.from('pptx'); },
  });
  const { readFile } = await import('node:fs/promises');
  expect(await readFile(result.paths.htmlPath, 'utf8')).toBe(html.toString());
  expect(result.report.checks).toContainEqual(expect.objectContaining({ code: 'visual_critic_skipped', passed: false }));
});

it('reports malformed chart data before exporting a blank panel', async () => {
  const outDir = await mkdtemp(join(tmpdir(), 'ai-ppt-html-'));
  const exportPptx = vi.fn();
  const result = await exportHtmlFileToPptx({
    html: Buffer.from('<section class="slide"><div data-chart="bad"></div></section>'),
    fileName: 'deck.html', outDir, unpackScriptPath: '', exportPptx,
  });
  expect(exportPptx).not.toHaveBeenCalled();
  expect(result.report.failureReason).toContain('data-chart parse error');
});
