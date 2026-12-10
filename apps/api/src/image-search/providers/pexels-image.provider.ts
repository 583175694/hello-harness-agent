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

type PexelsPhoto = {
  id: number;
  width: number;
  height: number;
  url?: string;
  photographer?: string;
  photographer_url?: string;
  avg_color?: string;
  alt?: string;
  src?: {
    original?: string;
    large2x?: string;
    large?: string;
    medium?: string;
  };
};

type PexelsSearchResponse = {
  photos?: PexelsPhoto[];
};

function combineTimeoutSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

function inferImageExt(url: string, contentType?: string | null): ImageExt {
  const ct = contentType?.toLowerCase() ?? '';
  if (ct.includes('image/png')) return 'png';
  if (ct.includes('image/webp')) return 'webp';
  const pathname = url.split('?')[0]?.toLowerCase() ?? '';
  if (pathname.endsWith('.png')) return 'png';
  if (pathname.endsWith('.webp')) return 'webp';
  if (pathname.endsWith('.jpeg')) return 'jpeg';
  return 'jpg';
}

@Injectable()
export class PexelsImageProvider implements ImageSearchProviderAdapter {
  readonly name = 'pexels';

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(this.config.get<string>(ENV_KEYS.pexelsApiKey)?.trim());
  }

  async search(query: ImageSearchQuery, signal?: AbortSignal): Promise<RawImageSearchCandidate[]> {
    const apiKey = this.config.get<string>(ENV_KEYS.pexelsApiKey)?.trim();
    if (!apiKey) {
      throw new Error('PexelsApiKeyNotConfigured');
    }

    const baseUrl = this.config.get<string>(ENV_KEYS.pexelsApiUrl) ?? ENV_DEFAULTS.pexelsApiUrl;
    const url = new URL(baseUrl);
    url.searchParams.set('query', query.query);
    // 多取少量候选以便个别图片下载失败时补位。
    const perPage = Math.min(Math.max(query.count * 2, 5), 15);
    url.searchParams.set('per_page', String(perPage));
    if (query.orientation) {
      url.searchParams.set('orientation', query.orientation);
    }
    if (query.color) {
      url.searchParams.set('color', query.color);
    }

    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: apiKey,
        Accept: 'application/json',
      },
      signal: combineTimeoutSignal(IMAGE_SEARCH_LIMITS.providerTimeoutMs, signal),
    });

    if (!response.ok) {
      throw new Error(`PexelsSearchFailed:${response.status}`);
    }

    const data = (await response.json()) as PexelsSearchResponse;
    const photos = Array.isArray(data.photos) ? data.photos : [];
    const candidates: RawImageSearchCandidate[] = [];

    for (const photo of photos) {
      const downloadUrl = photo.src?.large2x || photo.src?.large || photo.src?.original;
      if (!downloadUrl || !Number.isFinite(photo.width) || !Number.isFinite(photo.height)) {
        continue;
      }
      if (photo.width <= 0 || photo.height <= 0) {
        continue;
      }

      candidates.push({
        externalId: String(photo.id),
        provider: this.name,
        downloadUrl,
        ...(photo.url ? { sourceUrl: photo.url } : {}),
        width: Math.round(photo.width),
        height: Math.round(photo.height),
        ...(photo.avg_color ? { avgColor: photo.avg_color } : {}),
        ...(photo.alt?.trim() ? { alt: photo.alt.trim() } : {}),
        ...(photo.photographer?.trim() ? { photographer: photo.photographer.trim() } : {}),
        ...(photo.photographer_url ? { photographerUrl: photo.photographer_url } : {}),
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
      throw new Error(`PexelsDownloadFailed:${response.status}`);
    }

    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader) {
      const declaredBytes = Number(contentLengthHeader);
      if (Number.isFinite(declaredBytes) && declaredBytes > IMAGE_SEARCH_LIMITS.maxImageBytes) {
        throw new Error('PexelsImageTooLarge');
      }
    }

    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg';
    if (!contentType.startsWith('image/')) {
      throw new Error(`PexelsUnexpectedContentType:${contentType}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (buffer.byteLength === 0) {
      throw new Error('PexelsEmptyImage');
    }
    if (buffer.byteLength > IMAGE_SEARCH_LIMITS.maxImageBytes) {
      throw new Error('PexelsImageTooLarge');
    }

    return { buffer, contentType };
  }
}
