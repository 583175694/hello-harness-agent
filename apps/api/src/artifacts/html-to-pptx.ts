import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { BuildDeckResult } from '@harness/ai-ppt';
import { runPptVisualCritic } from './ppt-visual-critic';

/** 与 @harness/ai-ppt 的 exportHtmlFileToPptx 保持结构兼容。 */
export const ARTIFACTS_PPT_EXPORT_OPTIONS = Symbol('ARTIFACTS_PPT_EXPORT_OPTIONS');

export type ArtifactsPptExportOptions = {
  run?: HtmlToPptxRunner;
  exportPptx?: (htmlPath: string) => Promise<Buffer>;
};

export type HtmlToPptxRunner = (input: {
  html: Buffer;
  fileName: string;
  outDir: string;
  unpackScriptPath: string;
  exportPptx: (htmlPath: string) => Promise<Buffer>;
}) => Promise<BuildDeckResult>;

export function resolveUnpackScriptPath(): string {
  const moduleDir = __dirname;
  return (
    resolveFirstExisting([
      resolve(moduleDir, '../../../../scripts/ppt-unpack-check.py'),
      resolve(moduleDir, '../../../scripts/ppt-unpack-check.py'),
      resolve(process.cwd(), 'scripts/ppt-unpack-check.py'),
      resolve(process.cwd(), '../../scripts/ppt-unpack-check.py'),
    ]) ?? resolve(process.cwd(), 'scripts/ppt-unpack-check.py')
  );
}

function resolveFirstExisting(candidates: string[]): string | undefined {
  return candidates.find((candidate) => candidate.length > 0 && existsSync(candidate));
}

const DEFAULT_PPT_EXPORT_MAX_CONCURRENCY = 2;
let activePptExports = 0;
const pptExportWaiters: Array<() => void> = [];
const pptExportSlotContext = new AsyncLocalStorage<boolean>();

function resolvePptExportMaxConcurrency(): number {
  const raw = process.env.PPT_EXPORT_MAX_CONCURRENCY;
  const parsed = raw ? Number(raw) : DEFAULT_PPT_EXPORT_MAX_CONCURRENCY;
  return Number.isFinite(parsed) && parsed > 0
    ? Math.floor(parsed)
    : DEFAULT_PPT_EXPORT_MAX_CONCURRENCY;
}

export async function runWithPptExportSlot<T>(
  work: () => Promise<T>,
  maxConcurrency = resolvePptExportMaxConcurrency(),
): Promise<T> {
  if (pptExportSlotContext.getStore()) {
    return await work();
  }
  while (activePptExports >= maxConcurrency) {
    await new Promise<void>((resolve) => {
      pptExportWaiters.push(resolve);
    });
  }
  activePptExports += 1;
  try {
    return await pptExportSlotContext.run(true, work);
  } finally {
    activePptExports -= 1;
    pptExportWaiters.shift()?.();
  }
}

/**
 * `@harness/ai-ppt` is ESM while the API compiles to CommonJS. A static import
 * would be rewritten to require() and fail at boot, so resolve it at call time.
 * `new Function` keeps TypeScript from down-levelling this genuinely dynamic import.
 */
export async function loadDefaultHtmlFileExporter(): Promise<
  typeof import('@harness/ai-ppt').exportHtmlFileToPptx
> {
  const dynamicImport = new Function('specifier', 'return import(specifier)') as (
    specifier: string,
  ) => Promise<typeof import('@harness/ai-ppt')>;
  const pkg = await dynamicImport('@harness/ai-ppt');
  const defaultMediaCacheDir = join(
    resolve(process.cwd(), process.env.ARTIFACT_ROOT || '../../artifacts'),
    'media-cache',
    'images',
  );
  return (options) =>
    runWithPptExportSlot(() =>
      pkg.exportHtmlFileToPptx({
        mediaCacheDir: defaultMediaCacheDir,
        runVisualAudit: true,
        visualCritic: (contactSheetPath, slideCount) =>
          runPptVisualCritic({ contactSheetPath, slideCount }),
        ...options,
      }),
    );
}

export async function loadDefaultPptxExporter(): Promise<(htmlPath: string) => Promise<Buffer>> {
  const dynamicImport = new Function('specifier', 'return import(specifier)') as (
    specifier: string,
  ) => Promise<typeof import('@harness/ai-ppt')>;
  const pkg = await dynamicImport('@harness/ai-ppt');
  return (htmlPath) => runWithPptExportSlot(() => pkg.exportDeckToPptxBuffer(htmlPath));
}
