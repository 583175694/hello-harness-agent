import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';

import { ENV_DEFAULTS, ENV_KEYS } from '../../../src/bootstrap/env.constants';
import { PexelsImageProvider } from '../../../src/image-search/providers/pexels-image.provider';

function makeConfig(values: Record<string, string | undefined>): ConfigService {
  return {
    get: vi.fn((key: string, fallback?: string) => values[key] ?? fallback),
  } as unknown as ConfigService;
}

describe('PexelsImageProvider', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports configured state based on PEXELS_API_KEY', () => {
    const unconfigured = new PexelsImageProvider(makeConfig({}));
    expect(unconfigured.isConfigured()).toBe(false);

    const configured = new PexelsImageProvider(makeConfig({ [ENV_KEYS.pexelsApiKey]: 'test-key' }));
    expect(configured.isConfigured()).toBe(true);
  });

  it('calls Pexels search endpoint with query, orientation, color and Authorization header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          photos: [
            {
              id: 17753331,
              width: 4160,
              height: 2773,
              url: 'https://www.pexels.com/photo/17753331/',
              photographer: 'Feyza',
              photographer_url: 'https://www.pexels.com/@feyza',
              avg_color: '#7E7E7C',
              alt: 'Minimal architecture',
              src: {
                large2x: 'https://images.pexels.com/photos/17753331/pexels-photo-17753331.jpeg?w=940',
                large: 'https://images.pexels.com/photos/17753331/pexels-photo-17753331.jpeg?w=650',
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const provider = new PexelsImageProvider(
      makeConfig({
        [ENV_KEYS.pexelsApiKey]: 'secret-pexels-key',
        [ENV_KEYS.pexelsApiUrl]: ENV_DEFAULTS.pexelsApiUrl,
      }),
    );

    const results = await provider.search({
      query: 'modern architecture',
      orientation: 'landscape',
      color: 'blue',
      count: 3,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [requestUrl, requestInit] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(requestUrl.origin + requestUrl.pathname).toBe('https://api.pexels.com/v1/search');
    expect(requestUrl.searchParams.get('query')).toBe('modern architecture');
    expect(requestUrl.searchParams.get('orientation')).toBe('landscape');
    expect(requestUrl.searchParams.get('color')).toBe('blue');
    expect(requestUrl.searchParams.get('per_page')).toBe('6');
    expect(requestInit.headers).toMatchObject({ Authorization: 'secret-pexels-key' });

    expect(results).toEqual([
      {
        externalId: '17753331',
        provider: 'pexels',
        downloadUrl: 'https://images.pexels.com/photos/17753331/pexels-photo-17753331.jpeg?w=940',
        sourceUrl: 'https://www.pexels.com/photo/17753331/',
        width: 4160,
        height: 2773,
        avgColor: '#7E7E7C',
        alt: 'Minimal architecture',
        photographer: 'Feyza',
        photographerUrl: 'https://www.pexels.com/@feyza',
        preferredExt: 'jpeg',
      },
    ]);
  });

  it('downloads image binary and rejects non-image or empty responses', async () => {
    const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(bytes, { status: 200, headers: { 'content-type': 'image/jpeg' } }),
      ),
    );

    const provider = new PexelsImageProvider(makeConfig({ [ENV_KEYS.pexelsApiKey]: 'key' }));
    const binary = await provider.downloadImage({
      externalId: '1',
      provider: 'pexels',
      downloadUrl: 'https://images.pexels.com/photos/1/a.jpg',
      width: 1200,
      height: 800,
    });

    expect(binary.contentType).toBe('image/jpeg');
    expect(binary.buffer.equals(Buffer.from(bytes))).toBe(true);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<html>oops</html>', { status: 200, headers: { 'content-type': 'text/html' } }),
      ),
    );

    await expect(
      provider.downloadImage({
        externalId: '1',
        provider: 'pexels',
        downloadUrl: 'https://images.pexels.com/photos/1/a.jpg',
        width: 1200,
        height: 800,
      }),
    ).rejects.toThrow('PexelsUnexpectedContentType:text/html');
  });
});
