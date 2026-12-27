import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { prepareImagesForPptx } from '../src/index.js';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) {
    c ^= byte;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createSolidPng(width: number, height: number): Buffer {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    raw[y * rowSize] = 0;
    for (let x = 0; x < width; x++) {
      const idx = y * rowSize + 1 + x * 3;
      raw[idx] = 40;
      raw[idx + 1] = 120;
      raw[idx + 2] = 200;
    }
  }
  const idat = deflateSync(raw);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// Allow for Chromium startup under parallel CI load.
describe('prepareImagesForPptx', { timeout: 15_000 }, () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
    tempDirs.length = 0;
  });

  it('pre-crops object-fit:cover images to match their rendered box and detects broken images', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ppt-prepare-img-'));
    tempDirs.push(dir);
    const htmlPath = join(dir, 'deck.html');

    // 400x100 wide image placed inside a 200x200 square box with object-fit: cover
    const widePng = createSolidPng(400, 100);
    const dataUri = `data:image/png;base64,${widePng.toString('base64')}`;

    const html = `<!DOCTYPE html><html><body>
      <section class="slide" style="width:1280px;height:720px;position:relative;">
        <img id="cover-img" src="${dataUri}" style="width:200px;height:200px;object-fit:cover;display:block;" />
        <img id="broken-img" src="data:image/png;base64,notvalid" style="width:100px;height:100px;display:block;" />
      </section>
    </body></html>`;
    await writeFile(htmlPath, html, 'utf8');

    const res = await prepareImagesForPptx(htmlPath);
    expect(res.processedCount).toBe(1);
    expect(res.brokenImages).toHaveLength(1);
    expect(res.html).toContain('object-fit: fill');

    // Verify the rewritten image now has 1:1 natural dimensions matching the 200x200 box (400x400 at 2x)
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.setContent(res.html, { waitUntil: 'load' });
      const dims = await page.evaluate(() => {
        const img = document.getElementById('cover-img') as HTMLImageElement;
        return { w: img.naturalWidth, h: img.naturalHeight, fit: img.style.objectFit };
      });
      expect(dims.w).toBe(400);
      expect(dims.h).toBe(400);
      expect(dims.fit).toBe('fill');
    } finally {
      await browser.close();
    }
  });
});
