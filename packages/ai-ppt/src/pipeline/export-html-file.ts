import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { materializePptComponents } from '../charts/materialize.js';
import { inlineLocalMediaImages } from '../export/inline-media-images.js';
import { lintPresentationHtml } from '../preflight/lint-html.js';
import {
  runVisualLayoutAudit,
  type VisualLayoutAuditResult,
} from '../preflight/visual-audit.js';
import type { BuildDeckResult, ExportReport } from '../types.js';
import {
  runUnpackCheckStrict,
  unpackToExportChecks,
  unpackValidationPassed,
} from '../verify/unpack-report.js';

export type VisualCriticResult = {
  skipped: boolean;
  verdict?: 'pass' | 'revise';
  issues?: string[];
  reason?: string;
};

export type ExportHtmlFileOptions = {
  html: Buffer;
  fileName: string;
  outDir: string;
  unpackScriptPath: string;
  exportPptx: (htmlPath: string) => Promise<Buffer>;
  mediaCacheDir?: string;
  runVisualAudit?: boolean;
  visualAuditor?: (html: string, contactSheetPath?: string) => Promise<VisualLayoutAuditResult>;
  visualCritic?: (contactSheetPath: string, slideCount: number) => Promise<VisualCriticResult>;
};

/**
 * 把已交付的演示 HTML 转成 PPTX。
 *
 * 与 buildDeck 的区别是不重新渲染 deck plan：内容与样式完全沿用用户确认过的
 * HTML。这样既避免大 deck plan 在模型输出预算内被截断，也不会产生“再生成一次
 * 后选版式变了”的漂移。仍复用同一份 unpack 校验，PPTF 不达标就降级 HTML。
 */
export async function exportHtmlFileToPptx(
  options: ExportHtmlFileOptions,
): Promise<BuildDeckResult> {
  await mkdir(options.outDir, { recursive: true });
  const htmlPath = join(options.outDir, 'deck.html');
  const pptxPath = join(options.outDir, 'deck.pptx');
  const reportPath = join(options.outDir, 'export-report.json');
  // 复用旧 HTML 时也要满足跨环境字体门禁：浏览器与 PowerPoint 默认并不保证
  // PingFang/系统字体可用，统一换成项目已验证的 CJK 字体栈，只改字体声明，
  // 不动版式与内容。
  // 先把旧稿的字体栈归一化成镜像可解析的字族，再做静态契约检查：模型手写的
  // 稿子常见 PingFang SC / -apple-system，归一化后它们不再构成导出风险，若在
  // 归一化前 lint 会把本来能成功导出的稿子误杀。
  const materialized = materializePptComponents(options.html.toString('utf8'));
  const normalizedHtml = normalizeFontStack(materialized.html);
  const inlinedMedia = await inlineLocalMediaImages(normalizedHtml, {
    mediaCacheDir: options.mediaCacheDir,
  });
  const html = inlinedMedia.html;
  await writeFile(htmlPath, html, 'utf8');

  const report: ExportReport = {
    planVersion: 1,
    env: { fonts: [] },
    checks: [],
    degrade: 'none',
  };

  if (inlinedMedia.inlinedCount > 0 || inlinedMedia.missingFiles.length > 0) {
    const mediaOk = inlinedMedia.missingFiles.length === 0;
    report.checks.push({
      code: 'html_media_images',
      level: 'error',
      passed: mediaOk,
      value: inlinedMedia.inlinedCount,
      ...(mediaOk ? {} : { detail: `missing media images: ${inlinedMedia.missingFiles.join(', ')}` }),
    });
    if (!mediaOk) {
      report.degrade = 'html_only';
      report.failureCode = 'missing_media_image';
      report.failureReason = `Missing local media cache image(s): ${inlinedMedia.missingFiles.join(', ')}`;
      await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      return { ok: false, paths: { htmlPath, reportPath }, html, report };
    }
  }

  // 生成侧门禁：模型直接写的 HTML 没有 deck plan 可比对，先把契约里可静态
  // 判定的部分挡在导出前，避免白等一轮浏览器导出才发现版式不可收敛。
  const lint = lintPresentationHtml(html);
  report.checks.push(...lint.checks);
  const brokenVisuals = materialized.errors.filter(issue => !issue.startsWith('unknown data-icon'));
  if (materialized.errors.length) {
    report.checks.push({
      code: 'component_materialization',
      level: brokenVisuals.length ? 'error' : 'warn',
      passed: false,
      detail: materialized.errors.join('; '),
    });
  }
  if (!lint.passed || brokenVisuals.length) {
    report.degrade = 'html_only';
    report.failureCode = 'html_contract_violation';
    report.failureReason = [...brokenVisuals, ...lint.issues].join('; ') || 'HTML does not satisfy the presentation contract';
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    return { ok: false, paths: { htmlPath, reportPath }, html, report };
  }

  if (options.runVisualAudit || options.visualAuditor) {
    const contactSheetPath = join(options.outDir, 'contact-sheet.png');
    const auditor =
      options.visualAuditor ??
      ((targetHtml: string, sheetPath?: string) =>
        runVisualLayoutAudit(targetHtml, { contactSheetPath: sheetPath }));
    const audit = await auditor(html, contactSheetPath);
    report.checks.push(...audit.checks);
    if (!audit.passed) {
      report.degrade = 'html_only';
      report.failureCode = 'visual_layout_defect';
      report.failureReason =
        audit.issues
          .filter((i) => i.level === 'error')
          .map((i) => i.message)
          .join('; ') || 'Visual layout audit failed';
      await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      return { ok: false, paths: { htmlPath, reportPath }, html, report };
    }
    if (options.visualCritic && audit.contactSheetPath) {
      try {
        const critic = await options.visualCritic(audit.contactSheetPath, audit.slideCount);
        if (critic.skipped) {
          report.checks.push({ code: 'visual_critic_skipped', level: 'warn', passed: false, detail: critic.reason });
        } else if (critic.verdict === 'revise') {
          report.checks.push({
            code: 'visual_critic',
            level: 'warn',
            passed: false,
            detail: critic.issues?.join('; ') || 'Visual review requested',
          });
        } else if (critic.verdict === 'pass') {
          report.checks.push({
            code: 'visual_critic',
            level: 'warn',
            passed: true,
          });
        }
      } catch {
        report.checks.push({ code: 'visual_critic_skipped', level: 'warn', passed: false, detail: 'critic_error' });
      }
    }
  }

  const startedAt = Date.now();
  let exportError: string | undefined;
  try {
    const workPath = join(options.outDir, 'conversion.html');
    await writeFile(workPath, html, 'utf8');
    const buffer = await options.exportPptx(workPath);
    if (buffer.length === 0) throw new Error('导出的 PPTX 为空。');
    await writeFile(pptxPath, buffer);
  } catch (error) {
    exportError = error instanceof Error ? error.message : String(error);
  }
  report.checks.push({
    code: 'export',
    level: 'error',
    passed: !exportError,
    detail: exportError,
    value: Date.now() - startedAt,
  });
  report.metrics = { exportMs: Date.now() - startedAt };
  if (exportError) {
    report.degrade = 'html_only';
    report.failureCode = 'export_failed';
    report.failureReason = exportError;
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    return { ok: false, paths: { htmlPath, reportPath }, html, report };
  }

  const slideCount = lint.slideCount;
  let unpack;
  try {
    unpack = await runUnpackCheckStrict({
      pptxPath,
      htmlPath,
      unpackScriptPath: options.unpackScriptPath,
      jsonOutPath: reportPath,
    });
  } catch (error) {
    report.degrade = 'html_only';
    report.failureCode = 'validation_failed';
    report.failureReason = `unpack check failed: ${error instanceof Error ? error.message : String(error)}`;
    report.checks.push({
      code: 'unpack_passed',
      level: 'error',
      passed: false,
      detail: report.failureReason,
    });
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    return {
      ok: false,
      paths: { htmlPath, pptxPath, reportPath },
      html,
      report,
      pptxBuffer: await readPptxBuffer(pptxPath),
    };
  }

  const checks = unpackToExportChecks(unpack, slideCount);
  report.checks.push(...checks);
  report.metrics = {
    ...report.metrics,
    slides: unpack.slides,
    tables: unpack.tables,
    runs: unpack.runs,
    cjkCoverage: unpack.cjkCoverage,
  };
  const passed = unpackValidationPassed(unpack, slideCount);
  report.degrade = passed ? 'none' : 'html_only';
  if (!passed) {
    report.failureCode = 'validation_failed';
    report.failureReason =
      checks
        .filter((check) => !check.passed)
        .map((check) => `${check.code}${check.detail ? `: ${check.detail}` : ''}`)
        .join('; ') || 'unpack check failed';
  }
  await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return {
    ok: passed,
    paths: { htmlPath, pptxPath, reportPath },
    html,
    report,
    pptxBuffer: await readPptxBuffer(pptxPath),
  };
}

function normalizeFontStack(html: string): string {
  // Only rewrite font-family inside <style>...</style> blocks so inline
  // style="..." attributes (e.g. on <svg>) never get unescaped double quotes
  // that truncate the attribute and corrupt the tag.
  return html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/giu, (_full, open: string, css: string, close: string) => {
    const patchedCss = css.replace(
      /font-family\s*:\s*[^;{}]+(?:;|\s*(?=\}))/giu,
      'font-family: "Noto Sans CJK SC", "Noto Sans SC", "Microsoft YaHei", sans-serif;',
    );
    return `${open}${patchedCss}${close}`;
  });
}

async function readPptxBuffer(path: string): Promise<Buffer | undefined> {
  try {
    return await readFile(path);
  } catch {
    return undefined;
  }
}
