import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ENV_DEFAULTS, ENV_KEYS } from '../../bootstrap/env.constants';
import { IMAGE_SEARCH_LIMITS } from '../image-search.constants';
import type {
  DownloadedImageBinary,
  ImageExt,
  ImageSearchProviderAdapter,
  ImageSearchQuery,
  RawImageSearchCandidate,
} from '../image-search.types';

type PixabayHit = {
  id: number;
  pageURL?: string;
  tags?: string;
  user?: string;
  user_id?: number;
  webformatURL?: string;
  largeImageURL?: string;
  imageWidth?: number;
  imageHeight?: number;
  webformatWidth?: number;
  webformatHeight?: number;
};

type PixabaySearchResponse = {
  hits?: PixabayHit[];
};

const PIXABAY_SUPPORTED_COLORS = new Set([
  'grayscale',
  'transparent',
  'red',
  'orange',
  'yellow',
  'green',
  'turquoise',
  'blue',
  'lilac',
  'pink',
  'white',
  'gray',
  'black',
  'brown',
]);

function combineTimeoutSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

function inferImageExt(url: string): ImageExt {
  const pathname = url.split('?')[0]?.toLowerCase() ?? '';
  if (pathname.endsWith('.png')) return 'png';
  if (pathname.endsWith('.webp')) return 'webp';
  if (pathname.endsWith('.jpeg')) return 'jpeg';
  return 'jpg';
}

function formatPixabayTags(rawTags?: string): string | undefined {
  if (!rawTags?.trim()) return undefined;
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const tag of rawTags.split(',')) {
    const cleaned = tag.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(cleaned);
    if (unique.length >= 6) break;
  }
  return unique.length > 0 ? unique.join(', ') : undefined;
}

@Injectable()
export class PixabayImageProvider implements ImageSearchProviderAdapter {
  readonly name = 'pixabay';

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(this.config.get<string>(ENV_KEYS.pixabayApiKey)?.trim());
  }

  async search(query: ImageSearchQuery, signal?: AbortSignal): Promise<RawImageSearchCandidate[]> {
    const apiKey = this.config.get<string>(ENV_KEYS.pixabayApiKey)?.trim();
    if (!apiKey) {
      throw new Error('PixabayApiKeyNotConfigured');
    }

    const baseUrl = this.config.get<string>(ENV_KEYS.pixabayApiUrl) ?? ENV_DEFAULTS.pixabayApiUrl;
    const url = new URL(baseUrl);
    url.searchParams.set('key', apiKey);
    // Pixabay API q 参数上限为 100 个字符。
    url.searchParams.set('q', query.query.trim().slice(0, 100));
    url.searchParams.set('image_type', 'photo');
    url.searchParams.set('safesearch', 'true');
    const perPage = Math.min(Math.max(query.count * 2, 5), 15);
    url.searchParams.set('per_page', String(perPage));

    if (query.orientation === 'landscape') {
      url.searchParams.set('orientation', 'horizontal');
    } else if (query.orientation === 'portrait') {
      url.searchParams.set('orientation', 'vertical');
    }

    const normalizedColor = query.color?.trim().toLowerCase();
    if (normalizedColor && PIXABAY_SUPPORTED_COLORS.has(normalizedColor)) {
      url.searchParams.set('colors', normalizedColor);
    }

    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: combineTimeoutSignal(IMAGE_SEARCH_LIMITS.providerTimeoutMs, signal),
    });

    if (!response.ok) {
      throw new Error(`PixabaySearchFailed:${response.status}`);
    }

    const data = (await response.json()) as PixabaySearchResponse;
    const hits = Array.isArray(data.hits) ? data.hits : [];
    const candidates: RawImageSearchCandidate[] = [];

    for (const hit of hits) {
      const downloadUrl = hit.largeImageURL || hit.webformatURL;
      const width = hit.imageWidth || hit.webformatWidth || 0;
      const height = hit.imageHeight || hit.webformatHeight || 0;
      if (!downloadUrl || width <= 0 || height <= 0) {
        continue;
      }

      const alt = formatPixabayTags(hit.tags);
      const photographer = hit.user?.trim();
      const photographerUrl =
        photographer && hit.user_id
          ? `https://pixabay.com/users/${encodeURIComponent(photographer)}-${hit.user_id}/`
          : undefined;

      candidates.push({
        externalId: String(hit.id),
        provider: this.name,
        downloadUrl,
        ...(hit.pageURL ? { sourceUrl: hit.pageURL } : {}),
        width: Math.round(width),
        height: Math.round(height),
        ...(alt ? { alt } : {}),
        ...(photographer ? { photographer } : {}),
        ...(photographerUrl ? { photographerUrl } : {}),
        preferredExt: inferImageExt(downloadUrl),
      });
    }

    return candidates;
  }

  async downloadImage(
    candidate: RawImageSearchCandidate,
    signal?: AbortSignal,
  ): Promise<DownloadedImageBinary> {
    const response = await fetch(candidate.downloadUrl, {
      method: 'GET',
      signal: combineTimeoutSignal(IMAGE_SEARCH_LIMITS.downloadTimeoutMs, signal),
    });

    if (!response.ok) {
      throw new Error(`PixabayDownloadFailed:${response.status}`);
    }

    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader) {
      const declaredBytes = Number(contentLengthHeader);
      if (Number.isFinite(declaredBytes) && declaredBytes > IMAGE_SEARCH_LIMITS.maxImageBytes) {
        throw new Error('PixabayImageTooLarge');
      }
    }

    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg';
    if (!contentType.startsWith('image/')) {
      throw new Error(`PixabayUnexpectedContentType:${contentType}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (buffer.byteLength === 0) {
      throw new Error('PixabayEmptyImage');
    }
    if (buffer.byteLength > IMAGE_SEARCH_LIMITS.maxImageBytes) {
      throw new Error('PixabayImageTooLarge');
    }

    return { buffer, contentType };
  }
}
