// Use the workspace's installed browser driver only for the optional regression check.
import { URL } from 'node:url';
import process from 'node:process';
import console from 'node:console';
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';

const writeMode = process.argv.includes('--write');

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.allocUnsafe(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.allocUnsafe(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodeLosslessPng(width, height, rgba) {
  let opaque = true;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] !== 255) {
      opaque = false;
      break;
    }
  }
  const bpp = opaque ? 3 : 4;
  const colorType = opaque ? 2 : 6;
  const stride = width * bpp;
  const pixels = opaque ? Buffer.allocUnsafe(height * stride) : Buffer.from(rgba);
  if (opaque) {
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      pixels[j] = rgba[i];
      pixels[j + 1] = rgba[i + 1];
      pixels[j + 2] = rgba[i + 2];
    }
  }
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  const raw = Buffer.allocUnsafe(height * (stride + 1));
  const candidates = [0, 1, 2, 3, 4].map(() => Buffer.allocUnsafe(stride));
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    const prevOff = (y - 1) * stride;
    let bestFilter = 0;
    let bestScore = Infinity;
    for (let f = 0; f < 5; f++) {
      const out = candidates[f];
      let score = 0;
      for (let x = 0; x < stride; x++) {
        const cur = pixels[rowOff + x];
        const a = x >= bpp ? pixels[rowOff + x - bpp] : 0;
        const b = y > 0 ? pixels[prevOff + x] : 0;
        const c = x >= bpp && y > 0 ? pixels[prevOff + x - bpp] : 0;
        let pred = 0;
        if (f === 1) pred = a;
        else if (f === 2) pred = b;
        else if (f === 3) pred = (a + b) >> 1;
        else if (f === 4) pred = paeth(a, b, c);
        const val = (cur - pred) & 255;
        out[x] = val;
        score += val < 128 ? val : 256 - val;
      }
      if (score < bestScore) {
        bestScore = score;
        bestFilter = f;
      }
    }
    raw[y * (stride + 1)] = bestFilter;
    candidates[bestFilter].copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.allocUnsafe(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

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
    if (writeMode) {
      const { width, height, b64 } = await page.evaluate(async (key) => {
        const link = globalThis.document.querySelector('#' + key + ' a');
        if (!link || link.download !== key + '.png' || !link.href.startsWith('data:image/png;base64,'))
          throw Error(key + ' missing PNG export');
        const exported = new globalThis.Image();
        exported.src = link.href;
        await exported.decode();
        const canvas = globalThis.document.createElement('canvas');
        canvas.width = exported.width;
        canvas.height = exported.height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(exported, 0, 0);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        const bytes = new Uint8Array(data.buffer);
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        return { width: canvas.width, height: canvas.height, b64: globalThis.btoa(binary) };
      }, key);
      const rgba = Buffer.from(b64, 'base64');
      const png = encodeLosslessPng(width, height, rgba);
      await writeFile(url, png);
    }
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
