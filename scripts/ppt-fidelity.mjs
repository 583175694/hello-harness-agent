/* global document, NodeFilter */
import process from 'node:process';
import console from 'node:console';
import { Buffer } from 'node:buffer';
// Run after pnpm --filter @harness/ai-ppt build. Only use trusted local fixtures.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import {
  buildDeck,
  deckPlanSchema,
  exportDeckToPptxBuffer,
  exportHtmlFileToPptx,
  inlineLocalMediaImages,
  materializePptComponents,
  renderDeckToHtml,
} from '../packages/ai-ppt/dist/index.js';
import { launchChromium } from '../packages/ai-ppt/dist/preflight/browser.js';

const [source, destination] = process.argv.slice(2);
if (!source || !destination)
  throw new Error('Usage: node scripts/ppt-fidelity.mjs plan.json|deck.html NEW_DIRECTORY');
const outDir = resolve(destination);
await mkdir(outDir); // Never mix evidence from different runs.
const raw = await readFile(source, 'utf8');
const plan = source.endsWith('.json') ? deckPlanSchema.parse(JSON.parse(raw)) : null;
const mediaCacheDir = join(dirname(resolve(source)), 'images');
const preview = plan
  ? (
      await inlineLocalMediaImages(renderDeckToHtml(plan), {
        mediaCacheDir,
        imageSourcesOnly: true,
      })
    ).html
  : materializePptComponents(raw).html;
// 对照截图通过 file:// 打开，HTML 组也要能看到原始媒体。实际导出仍使用未内联的输入。
const localPreview = plan
  ? preview
  : (await inlineLocalMediaImages(preview, { mediaCacheDir })).html;
await writeFile(join(outDir, 'preview.html'), localPreview);
const options = { outDir, mediaCacheDir, unpackScriptPath: resolve('scripts/ppt-unpack-check.py') };
const result = plan
  ? await buildDeck({ ...options, plan })
  : await exportHtmlFileToPptx({
      ...options,
      html: Buffer.from(preview),
      fileName: source,
      runVisualAudit: true,
      exportPptx: exportDeckToPptxBuffer,
    });
if (!result.pptxBuffer) throw new Error(result.report.failureReason);
const browser = await launchChromium();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const manifest = {
    chrome: browser.version(),
    preserveFonts: process.env.PPT_PRESERVE_FONTS === '1',
    slides: [],
  };
  for (const [stage, name] of Object.entries({ A: 'preview', B: 'deck', C: 'conversion' })) {
    await page.goto(pathToFileURL(join(outDir, name + '.html')).href, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    const slides = page.locator('.slide');
    const count = await slides.count();
    if (!count || (stage !== 'A' && count !== manifest.slides.length))
      throw new Error('Slide count mismatch');
    for (let i = 0; i < count; i++) {
      const slide = slides.nth(i);
      if (stage === 'A') {
        manifest.slides.push(
          await slide.evaluate((el) => {
            const boxes = [];
            const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
            const root = el.getBoundingClientRect();
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const parent = node.parentElement;
              if (
                !node.textContent.trim() ||
                parent.closest('svg,script,style') ||
                !parent.checkVisibility()
              )
                continue;
              const range = document.createRange();
              range.selectNodeContents(node);
              for (const rect of range.getClientRects()) {
                boxes.push([rect.left - root.left, rect.top - root.top, rect.width, rect.height]);
              }
            }
            return { text: el.innerText, boxes };
          }),
        );
      }
      await slide.screenshot({
        path: join(outDir, stage + (i + 1) + '.png'),
        animations: 'disabled',
      });
    }
  }
  await writeFile(join(outDir, 'manifest.json'), JSON.stringify(manifest));
} finally {
  await browser.close();
}
const { stdout } = await promisify(execFile)(process.env.PYTHON || 'python3', [
  'scripts/ppt-fidelity.py',
  outDir,
]);
console.log(stdout);
if (!result.ok) throw new Error(result.report.failureReason);
