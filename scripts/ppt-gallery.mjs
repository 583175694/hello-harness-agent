/* global document */
// Offline gallery build. Serve only static slides to the web app.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import {
  PPT_THEME_LIST,
  inlineLocalMediaImages,
  renderDeckToHtml,
} from '../packages/ai-ppt/dist/index.js';
import { launchChromium } from '../packages/ai-ppt/dist/preflight/browser.js';
const root = 'packages/ai-ppt/fixtures';
const output = 'apps/web/public/ppt-themes/slides';
const browser = await launchChromium();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const counts = {};
  for (const { id } of PPT_THEME_LIST) {
    const fixture = join(root, id, 'deck-plan.json');
    const plan = JSON.parse(await readFile(fixture, 'utf8'));
    const { html, missingFiles } = await inlineLocalMediaImages(renderDeckToHtml(plan), {
      mediaCacheDir: join(root, id, 'images'),
      imageSourcesOnly: true,
    });
    if (missingFiles.length) throw Error(id + ' missing assets');
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready);
    const dir = join(output, id);
    await mkdir(dir, { recursive: true });
    const slides = page.locator('.slide');
    counts[id] = await slides.count();
    for (let i = 0; i < counts[id]; i++) {
      const bytes = await slides.nth(i).screenshot({ type: 'png', animations: 'disabled' });
      const task = execFile('magick', ['png:-', '-quality', '87', join(dir, i + 1 + '.webp')]);
      const done = new Promise((resolve, reject) => {
        task.on('error', reject);
        task.on('exit', (code) => (code ? reject(Error(id + ' image export failed')) : resolve()));
      });
      task.stdin.end(bytes);
      await done;
    }
  }
  await writeFile(
    'apps/web/src/features/agent/config/ppt-preview-counts.json',
    JSON.stringify(counts, null, 2) + '\n',
  );
} finally {
  await browser.close();
}
