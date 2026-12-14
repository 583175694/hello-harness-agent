import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { inlineLocalMediaImages } from '../src/index.js';

describe('inlineLocalMediaImages', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
    tempDirs.length = 0;
  });

  it('inlines /api/media/images/* references from mediaCacheDir into base64 data URIs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ppt-inline-media-'));
    tempDirs.push(dir);

    const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    await writeFile(join(dir, 'pexels-101.jpg'), jpgBytes);
    await writeFile(join(dir, 'bocha-abc123.png'), pngBytes);

    const html = `
      <section class="slide">
        <img src="/api/media/images/pexels-101.jpg" />
        <img src="/api/media/images/pexels-101.jpg" />
        <div style="background:url(/api/media/images/bocha-abc123.png)"></div>
      </section>
    `;

    const res = await inlineLocalMediaImages(html, { mediaCacheDir: dir });
    expect(res.inlinedCount).toBe(2);
    expect(res.missingFiles).toEqual([]);
    expect(res.html).toContain(`data:image/jpeg;base64,${jpgBytes.toString('base64')}`);
    expect(res.html).toContain(`data:image/png;base64,${pngBytes.toString('base64')}`);
    expect(res.html).not.toContain('/api/media/images/');
  });

  it('reports missing files and rejects path traversal or invalid extensions', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ppt-inline-media-'));
    tempDirs.push(dir);

    const html = `
      <section class="slide">
        <img src="/api/media/images/pexels-missing.jpg" />
        <img src="/api/media/images/..secret.jpg" />
        <img src="/api/media/images/pexels-123.exe" />
      </section>
    `;

    const res = await inlineLocalMediaImages(html, { mediaCacheDir: dir });
    expect(res.inlinedCount).toBe(0);
    expect(res.missingFiles).toEqual(['pexels-missing.jpg', '..secret.jpg', 'pexels-123.exe']);
  });
});
