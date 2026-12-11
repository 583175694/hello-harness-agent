import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';

import { ENV_KEYS } from '../../../src/bootstrap/env.constants';
import { ImageMediaCacheService } from '../../../src/image-search/image-media-cache.service';
import { ImageSearchService } from '../../../src/image-search/image-search.service';
import type {
  ImageSearchProviderAdapter,
  RawImageSearchCandidate,
} from '../../../src/image-search/image-search.types';

function makeConfig(values: Record<string, string | undefined>): ConfigService {
  return {
    get: vi.fn((key: string, fallback?: string) => values[key] ?? fallback),
  } as unknown as ConfigService;
}

function makeProvider(
  name: string,
  opts: {
    configured?: boolean;
    candidates?: RawImageSearchCandidate[];
    searchError?: Error;
  } = {},
): ImageSearchProviderAdapter {
  return {
    name,
    isConfigured: () => opts.configured ?? true,
    search: vi.fn(async () => {
      if (opts.searchError) throw opts.searchError;
      return opts.candidates ?? [];
    }),
    downloadImage: vi.fn(async () => ({
      buffer: Buffer.from(`img-${name}`),
      contentType: 'image/jpeg',
    })),
  };
}

describe('ImageSearchService', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
    tempDirs.length = 0;
  });

  it('respects IMAGE_SEARCH_PROVIDERS priority and caches query results', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'img-svc-'));
    tempDirs.push(dir);
    const config = makeConfig({
      ARTIFACT_ROOT: dir,
      [ENV_KEYS.imageSearchProviders]: 'unsplash, pexels',
    });
    const cache = new ImageMediaCacheService(config);

    const pexels = makeProvider('pexels', {
      candidates: [
        {
          externalId: 'p1',
          provider: 'pexels',
          downloadUrl: 'https://example.com/p1.jpg',
          width: 1600,
          height: 900,
        },
      ],
    });
    const unsplash = makeProvider('unsplash', {
      candidates: [
        {
          externalId: 'u1',
          provider: 'unsplash',
          downloadUrl: 'https://example.com/u1.jpg',
          width: 1920,
          height: 1080,
        },
        {
          externalId: 'u2',
          provider: 'unsplash',
          downloadUrl: 'https://example.com/u2.jpg',
          width: 1920,
          height: 1080,
        },
      ],
    });

    const service = new ImageSearchService(config, cache, [pexels, unsplash]);
    expect(service.isEnabled()).toBe(true);
    expect(service.listEnabledProviders().map((p) => p.name)).toEqual(['unsplash', 'pexels']);

    const res1 = await service.search({ query: 'office', count: 2 });
    expect(res1.providers).toEqual(['unsplash', 'pexels']);
    expect(res1.results).toHaveLength(2);
    expect(res1.results[0]?.url).toBe('/api/media/images/unsplash-u1.jpg');
    expect(res1.results[1]?.url).toBe('/api/media/images/unsplash-u2.jpg');

    // 第二次同参数命中内存缓存，不再打外部 provider
    const res2 = await service.search({ query: 'office', count: 2 });
    expect(res2).toEqual(res1);
    expect(unsplash.search).toHaveBeenCalledTimes(1);
  });

  it('falls back to secondary provider when primary provider fails', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'img-svc-'));
    tempDirs.push(dir);
    const config = makeConfig({
      ARTIFACT_ROOT: dir,
      [ENV_KEYS.imageSearchProviders]: 'pexels,unsplash',
    });
    const cache = new ImageMediaCacheService(config);

    const pexels = makeProvider('pexels', { searchError: new Error('PexelsDown') });
    const unsplash = makeProvider('unsplash', {
      candidates: [
        {
          externalId: 'u9',
          provider: 'unsplash',
          downloadUrl: 'https://example.com/u9.jpg',
          width: 1280,
          height: 720,
        },
      ],
    });

    const service = new ImageSearchService(config, cache, [pexels, unsplash]);
    const res = await service.search({ query: 'mountain', count: 1 });
    expect(res.providers).toEqual(['unsplash']);
    expect(res.results).toHaveLength(1);
    expect(res.results[0]?.id).toBe('unsplash-u9');
  });

  it('reports disabled when no configured providers match', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'img-svc-'));
    tempDirs.push(dir);
    const config = makeConfig({
      ARTIFACT_ROOT: dir,
      [ENV_KEYS.imageSearchProviders]: 'pexels',
    });
    const cache = new ImageMediaCacheService(config);
    const pexels = makeProvider('pexels', { configured: false });

    const service = new ImageSearchService(config, cache, [pexels]);
    expect(service.isEnabled()).toBe(false);
    await expect(service.search({ query: 'sunset' })).rejects.toThrow(
      'ImageSearchProviderNotConfigured',
    );
  });

  it('prioritizes bocha for CJK queries while keeping configured order for English queries', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'img-svc-'));
    tempDirs.push(dir);
    const config = makeConfig({
      ARTIFACT_ROOT: dir,
      [ENV_KEYS.imageSearchProviders]: 'pexels,bocha',
    });
    const cache = new ImageMediaCacheService(config);

    const pexels = makeProvider('pexels', {
      candidates: [
        {
          externalId: 'p10',
          provider: 'pexels',
          downloadUrl: 'https://example.com/p10.jpg',
          width: 1280,
          height: 720,
        },
      ],
    });
    const bocha = makeProvider('bocha', {
      candidates: [
        {
          externalId: 'b10',
          provider: 'bocha',
          downloadUrl: 'https://example.com/b10.jpg',
          width: 1280,
          height: 720,
        },
      ],
    });

    const service = new ImageSearchService(config, cache, [pexels, bocha]);

    const cjkRes = await service.search({ query: '茶卡盐湖', count: 1 });
    expect(cjkRes.providers[0]).toBe('bocha');
    expect(cjkRes.results[0]?.provider).toBe('bocha');

    const enRes = await service.search({ query: 'salt lake landscape', count: 1 });
    expect(enRes.providers[0]).toBe('pexels');
    expect(enRes.results[0]?.provider).toBe('pexels');
  });
});
