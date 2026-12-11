import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';

import { ENV_DEFAULTS, ENV_KEYS } from '../../../src/bootstrap/env.constants';
import { BochaImageProvider } from '../../../src/image-search/providers/bocha-image.provider';

function makeConfig(values: Record<string, string | undefined>): ConfigService {
  return {
    get: vi.fn((key: string, fallback?: string) => values[key] ?? fallback),
  } as unknown as ConfigService;
}

async function makePng(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 64, g: 128, b: 192 },
    },
  })
    .png({ compressionLevel: 0 })
    .toBuffer();
}

describe('BochaImageProvider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports configured state based on BOCHA_SEARCH_API_KEY', () => {
    const unconfigured = new BochaImageProvider(makeConfig({}));
    expect(unconfigured.isConfigured()).toBe(false);

    const configured = new BochaImageProvider(
      makeConfig({ [ENV_KEYS.bochaSearchApiKey]: 'bocha-key' }),
    );
    expect(configured.isConfigured()).toBe(true);
  });

  it('filters duplicates, icons, watermarked domains, and private hosts', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            images: {
              value: [
                {
                  contentUrl: 'http://tuyou.people.com.cn/images/icon07.png',
                  hostPageUrl: 'http://tuyou.people.com.cn/a',
                  width: 0,
                  height: 0,
                },
                {
                  contentUrl: 'https://pic.quanjing.com/28/lp/QJ9114863675.jpg',
                  hostPageUrl: 'https://www.quanjing.com/img',
                },
                {
                  contentUrl: 'http://127.0.0.1:8080/internal.jpg',
                  hostPageUrl: 'http://localhost/',
                },
                {
                  name: '茶卡盐湖倒影',
                  contentUrl: 'https://www.tibet.cn/cn/travel/W020210624326274674264.jpg',
                  thumbnailUrl: 'https://www.tibet.cn/cn/travel/thumb.jpg',
                  hostPageUrl: 'https://www.tibet.cn/cn/travel/202106/t20210624.html',
                  width: 0,
                  height: 0,
                },
                {
                  // duplicate URL
                  contentUrl: 'https://www.tibet.cn/cn/travel/W020210624326274674264.jpg',
                  hostPageUrl: 'https://www.tibet.cn/cn/travel/202106/t20210624.html',
                },
              ],
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new BochaImageProvider(
      makeConfig({
        [ENV_KEYS.bochaSearchApiKey]: 'secret-bocha-key',
        [ENV_KEYS.bochaSearchUrl]: ENV_DEFAULTS.bochaSearchUrl,
      }),
    );

    const results = await provider.search({
      query: '茶卡盐湖',
      orientation: 'landscape',
      count: 3,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      provider: 'bocha',
      downloadUrl: 'https://www.tibet.cn/cn/travel/W020210624326274674264.jpg',
      fallbackDownloadUrl: 'https://www.tibet.cn/cn/travel/thumb.jpg',
      sourceUrl: 'https://www.tibet.cn/cn/travel/202106/t20210624.html',
      referer: 'https://www.tibet.cn/cn/travel/202106/t20210624.html',
      alt: '茶卡盐湖倒影',
      requestedOrientation: 'landscape',
    });
    expect(results[0]?.externalId).toMatch(/^[0-9a-f]{16}$/);
  });

  it('validates real sharp dimensions, orientation, tiny images, and SSRF guard on download', async () => {
    const validLandscape = await makePng(640, 400);
    const tinyPng = await makePng(64, 64);
    const portraitPng = await makePng(500, 800);

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(new Uint8Array(validLandscape), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array(tinyPng), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(new Uint8Array(portraitPng), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new BochaImageProvider(
      makeConfig({ [ENV_KEYS.bochaSearchApiKey]: 'secret-bocha-key' }),
    );

    const ok = await provider.downloadImage({
      externalId: 'abcd1234',
      provider: 'bocha',
      downloadUrl: 'https://example.com/photo.png',
      referer: 'https://example.com/article',
      width: 0,
      height: 0,
      requestedOrientation: 'landscape',
    });
    expect(ok.width).toBe(640);
    expect(ok.height).toBe(400);
    const [, reqInit] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(reqInit.headers).toMatchObject({ Referer: 'https://example.com/article' });

    await expect(
      provider.downloadImage({
        externalId: 'tiny1',
        provider: 'bocha',
        downloadUrl: 'https://example.com/tiny.png',
        width: 0,
        height: 0,
      }),
    ).rejects.toThrow(/BochaImageTooSmall/);

    await expect(
      provider.downloadImage({
        externalId: 'portrait1',
        provider: 'bocha',
        downloadUrl: 'https://example.com/portrait.png',
        width: 0,
        height: 0,
        requestedOrientation: 'landscape',
      }),
    ).rejects.toThrow('BochaImageOrientationMismatch:500x800');

    await expect(
      provider.downloadImage({
        externalId: 'ssrf1',
        provider: 'bocha',
        downloadUrl: 'http://127.0.0.1:4318/secret.png',
        width: 0,
        height: 0,
      }),
    ).rejects.toThrow('BochaBlockedUrl');
  });
});
