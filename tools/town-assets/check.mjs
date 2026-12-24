// Use the workspace's installed browser driver only for the optional regression check.
import { URL } from 'node:url';
import process from 'node:process';
import console from 'node:console';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
const { chromium } = createRequire(new URL('../../apps/api/package.json', import.meta.url))(
  'playwright',
);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.goto(new URL('index.html', import.meta.url).href);
  for (const key of ['map', 'people']) {
    const url = new URL(
      '../../apps/web/src/features/agent/components/town/' + key + '.png',
      import.meta.url,
    );
    const src = 'data:image/png;base64,' + (await readFile(url)).toString('base64');
    const result = await page.evaluate(
      async ({ key, src }) => {
        const image = new globalThis.Image();
        image.src = src;
        await image.decode();
        const link = globalThis.document.querySelector('#' + key + ' a');
        if (link.download !== key + '.png' || !link.href.startsWith('data:image/png;base64,'))
          throw Error(key + ' missing PNG export');
        const exported = new globalThis.Image();
        exported.src = link.href;
        await exported.decode();
        const canvas = globalThis.document.createElement('canvas');
        canvas.width = exported.width;
        canvas.height = exported.height;
        const { width, height } = canvas;
        if (width !== image.width || height !== image.height) throw Error(key + ' size mismatch');
        const ctx = canvas.getContext('2d');
        ctx.drawImage(exported, 0, 0);
        const actual = ctx.getImageData(0, 0, width, height).data;
        ctx.clearRect(0, 0, width, height);
        ctx.drawImage(image, 0, 0);
        const expected = ctx.getImageData(0, 0, width, height).data;
        let count = 0,
          first = null;
        for (let i = 0; i < actual.length; i += 4) {
          for (let j = i; j < i + 4; j++)
            if (actual[j] !== expected[j]) {
              count++;
              first ??= [(i / 4) % width, Math.floor(i / 4 / width)];
              break;
            }
        }
        return { width, height, count, first };
      },
      { key, src },
    );
    console.log(key, result);
    if (result.count) process.exitCode = 1;
  }
} finally {
  await browser.close();
}
