import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';

import { ImageMediaCacheService } from '../../../src/image-search/image-media-cache.service';
import type { RawImageSearchCandidate } from '../../../src/image-search/image-search.types';

function makeConfig(artifactRoot: string): ConfigService {
  return {
    get: vi.fn((key: string, fallback?: string) => (key === 'ARTIFACT_ROOT' ? artifactRoot : fallback)),
  } as unknown as ConfigService;
}

describe('ImageMediaCacheService', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
    tempDirs.length = 0;
  });

  it('caches downloaded image on disk and deduplicates concurrent downloads', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'image-cache-'));
    tempDirs.push(dir);
    const cache = new ImageMediaCacheService(makeConfig(dir));

    const candidate: RawImageSearchCandidate = {
      externalId: '12345',
      provider: 'pexels',
      downloadUrl: 'https://images.pexels.com/photos/12345/photo.jpg',
      width: 1280,
      height: 720,
      preferredExt: 'jpg',
    };

    const payload = Buffer.from('fake-jpeg-data');
    const downloadFn = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 15));
      return { buffer: payload, contentType: 'image/jpeg' };
    });

    const [first, second] = await Promise.all([
      cache.ensureCached(candidate, downloadFn),
      cache.ensureCached(candidate, downloadFn),
    ]);

    expect(downloadFn).toHaveBeenCalledTimes(1);
    expect(first.publicUrl).toBe('/api/media/images/pexels-12345.jpg');
    expect(second.publicUrl).toBe(first.publicUrl);

    const readBack = await cache.readCached('pexels-12345.jpg');
    expect(readBack?.contentType).toBe('image/jpeg');
    expect(readBack?.buffer.equals(payload)).toBe(true);
  });

  it('rejects invalid filenames and path traversal attempts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'image-cache-'));
    tempDirs.push(dir);
    const cache = new ImageMediaCacheService(makeConfig(dir));

    expect(cache.resolveCachePath('../secret.jpg')).toBeNull();
    expect(cache.resolveCachePath('pexels-123.exe')).toBeNull();
    expect(await cache.readCached('../../etc/passwd')).toBeNull();
  });
});
