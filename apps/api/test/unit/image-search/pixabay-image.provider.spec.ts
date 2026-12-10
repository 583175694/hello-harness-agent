import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';

import { ENV_DEFAULTS, ENV_KEYS } from '../../../src/bootstrap/env.constants';
import { PixabayImageProvider } from '../../../src/image-search/providers/pixabay-image.provider';

function makeConfig(values: Record<string, string | undefined>): ConfigService {
  return {
    get: vi.fn((key: string, fallback?: string) => values[key] ?? fallback),
  } as unknown as ConfigService;
}

describe('PixabayImageProvider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports configured state based on PIXABAY_API_KEY', () => {
    const unconfigured = new PixabayImageProvider(makeConfig({}));
    expect(unconfigured.isConfigured()).toBe(false);

    const configured = new PixabayImageProvider(
      makeConfig({ [ENV_KEYS.pixabayApiKey]: 'pixabay-key' }),
    );
    expect(configured.isConfigured()).toBe(true);
  });

  it('maps orientation, supported colors, 100-char q cap, and deduplicated tags', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          hits: [
            {
              id: 2420845,
              pageURL: 'https://pixabay.com/photos/concrete-architecture-2420845/',
              tags: 'concrete, architecture, hole, concrete, modern, building, stone, art',
              user: 'Broesis',
              user_id: 5213623,
              largeImageURL: 'https://pixabay.com/get/g51fc4_1280.jpg',
              webformatURL: 'https://pixabay.com/get/ga9ed3_640.jpg',
              imageWidth: 5058,
              imageHeight: 3456,
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new PixabayImageProvider(
      makeConfig({
        [ENV_KEYS.pixabayApiKey]: 'secret-pixabay-key',
        [ENV_KEYS.pixabayApiUrl]: ENV_DEFAULTS.pixabayApiUrl,
      }),
    );

    const longQuery = 'a'.repeat(130);
    const results = await provider.search({
      query: longQuery,
      orientation: 'landscape',
      color: 'Blue',
      count: 3,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [requestUrl] = fetchMock.mock.calls[0] as [URL];
    expect(requestUrl.origin + requestUrl.pathname).toBe('https://pixabay.com/api/');
    expect(requestUrl.searchParams.get('key')).toBe('secret-pixabay-key');
    expect(requestUrl.searchParams.get('q')).toHaveLength(100);
    expect(requestUrl.searchParams.get('image_type')).toBe('photo');
    expect(requestUrl.searchParams.get('safesearch')).toBe('true');
    expect(requestUrl.searchParams.get('orientation')).toBe('horizontal');
    expect(requestUrl.searchParams.get('colors')).toBe('blue');
    expect(requestUrl.searchParams.get('per_page')).toBe('6');

    expect(results).toEqual([
      {
        externalId: '2420845',
        provider: 'pixabay',
        downloadUrl: 'https://pixabay.com/get/g51fc4_1280.jpg',
        sourceUrl: 'https://pixabay.com/photos/concrete-architecture-2420845/',
        width: 5058,
        height: 3456,
        alt: 'concrete, architecture, hole, modern, building, stone',
        photographer: 'Broesis',
        photographerUrl: 'https://pixabay.com/users/Broesis-5213623/',
        preferredExt: 'jpg',
      },
    ]);
  });

  it('omits unsupported color values and downloads image binary safely', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ hits: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(Uint8Array.from([0xff, 0xd8, 0xff]), {
          status: 200,
          headers: { 'content-type': 'image/jpeg' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new PixabayImageProvider(makeConfig({ [ENV_KEYS.pixabayApiKey]: 'key' }));
    await provider.search({
      query: 'minimal studio',
      orientation: 'square',
      color: '#ff00aa',
      count: 2,
    });

    const [requestUrl] = fetchMock.mock.calls[0] as [URL];
    expect(requestUrl.searchParams.has('orientation')).toBe(false);
    expect(requestUrl.searchParams.has('colors')).toBe(false);

    const binary = await provider.downloadImage({
      externalId: '2420845',
      provider: 'pixabay',
      downloadUrl: 'https://pixabay.com/get/g51fc4_1280.jpg',
      width: 1280,
      height: 874,
    });
    expect(binary.contentType).toBe('image/jpeg');
    expect(binary.buffer.byteLength).toBe(3);
  });
});
