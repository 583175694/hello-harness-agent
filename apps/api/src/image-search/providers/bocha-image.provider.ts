import { createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';

import type { ImageSearchOrientation } from '@harness/agent-protocol';
import { ENV_DEFAULTS, ENV_KEYS } from '../../bootstrap/env.constants';
import { IMAGE_SEARCH_LIMITS } from '../image-search.constants';
import type {
  DownloadedImageBinary,
  ImageExt,
  ImageSearchProviderAdapter,
  ImageSearchQuery,
  RawImageSearchCandidate,
} from '../image-search.types';

type BochaImageItem = {
  name?: string | null;
  thumbnailUrl?: string | null;
  contentUrl?: string | null;
  hostPageUrl?: string | null;
  width?: number | null;
  height?: number | null;
};

type BochaImageResponse = {
  data?: { images?: { value?: BochaImageItem[] } };
  images?: { value?: BochaImageItem[] };
};

const BLOCKED_STOCK_DOMAINS = [
  'quanjing.com',
  'vcg.com',
  'nipic.com',
  '58pic.com',
  'ibaotu.com',
  'veer.com',
  'shutterstock.com',
  'gettyimages.com',
] as const;

const JUNK_PATH_RE =
  /(?:^|[/._-])(icon|logo|avatar|favicon|sprite|badge|emoji|placeholder|loading)(?:[/._-\d]|$)|\.(?:gif|svg)(?:$|\?)/i;

const MIN_BYTE_SIZE = 12 * 1024;
const MIN_WIDTH = 480;
const MIN_HEIGHT = 280;

function combineTimeoutSignal(timeoutMs: number, signal?: AbortSignal): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
}

function isPrivateOrLocalHostname(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    host === 'localhost' ||
    host === 'localhost.localdomain' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  const ipVersion = isIP(host);
  if (ipVersion === 4) {
    const parts = host.split('.').map(Number);
    const [a, b] = parts;
    if (a === undefined || b === undefined) return true;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  } else if (ipVersion === 6) {
    if (host === '::1' || host === '::' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
      return true;
    }
  }
  return false;
}

function parseSafeHttpUrl(rawUrl: string | null | undefined): URL | null {
  if (!rawUrl?.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (isPrivateOrLocalHostname(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isBlockedStockDomain(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return BLOCKED_STOCK_DOMAINS.some(
    (domain) => lower === domain || lower.endsWith(`.${domain}`),
  );
}

function inferImageExt(url: string): ImageExt {
  const pathname = url.split('?')[0]?.toLowerCase() ?? '';
  if (pathname.endsWith('.png')) return 'png';
  if (pathname.endsWith('.webp')) return 'webp';
  if (pathname.endsWith('.jpeg')) return 'jpeg';
  return 'jpg';
}

function matchesOrientation(
  width: number,
  height: number,
  orientation?: ImageSearchOrientation,
): boolean {
  if (!orientation) return true;
  if (orientation === 'landscape') return width >= height;
  if (orientation === 'portrait') return height > width;
  return Math.abs(width - height) / Math.max(width, height) <= 0.3;
}

@Injectable()
export class BochaImageProvider implements ImageSearchProviderAdapter {
  readonly name = 'bocha';

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return Boolean(this.config.get<string>(ENV_KEYS.bochaSearchApiKey)?.trim());
  }

  async search(query: ImageSearchQuery, signal?: AbortSignal): Promise<RawImageSearchCandidate[]> {
    const apiKey = this.config.get<string>(ENV_KEYS.bochaSearchApiKey)?.trim();
    if (!apiKey) {
      throw new Error('BochaApiKeyNotConfigured');
    }

    const endpoint = this.config.get<string>(ENV_KEYS.bochaSearchUrl) ?? ENV_DEFAULTS.bochaSearchUrl;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        query: query.query,
        count: 20,
        freshness: 'noLimit',
        summary: false,
      }),
      signal: combineTimeoutSignal(IMAGE_SEARCH_LIMITS.providerTimeoutMs, signal),
    });

    if (!response.ok) {
      throw new Error(`BochaImageSearchFailed:${response.status}`);
    }

    const payload = (await response.json()) as BochaImageResponse;
    const items = payload.data?.images?.value ?? payload.images?.value ?? [];
    const seenUrls = new Set<string>();
    const candidates: RawImageSearchCandidate[] = [];

    for (const item of items) {
      const parsedContentUrl = parseSafeHttpUrl(item.contentUrl);
      if (!parsedContentUrl) continue;

      const normalizedUrl = parsedContentUrl.toString();
      if (seenUrls.has(normalizedUrl)) continue;
      seenUrls.add(normalizedUrl);

      if (isBlockedStockDomain(parsedContentUrl.hostname)) continue;
      if (JUNK_PATH_RE.test(parsedContentUrl.pathname + parsedContentUrl.search)) continue;

      const parsedHostUrl = parseSafeHttpUrl(item.hostPageUrl);
      const parsedThumbUrl = parseSafeHttpUrl(item.thumbnailUrl);
      const fallbackUrl =
        parsedThumbUrl && parsedThumbUrl.toString() !== normalizedUrl
          ? parsedThumbUrl.toString()
          : undefined;

      const externalId = createHash('sha256').update(normalizedUrl).digest('hex').slice(0, 16);
      const width = typeof item.width === 'number' && item.width > 0 ? Math.round(item.width) : 0;
      const height =
        typeof item.height === 'number' && item.height > 0 ? Math.round(item.height) : 0;

      candidates.push({
        externalId,
        provider: this.name,
        downloadUrl: normalizedUrl,
        ...(fallbackUrl ? { fallbackDownloadUrl: fallbackUrl } : {}),
        ...(parsedHostUrl
          ? { sourceUrl: parsedHostUrl.toString(), referer: parsedHostUrl.toString() }
          : {}),
        width,
        height,
        alt: item.name?.trim() || query.query,
        preferredExt: inferImageExt(normalizedUrl),
        ...(query.orientation ? { requestedOrientation: query.orientation } : {}),
      });
    }

    return candidates;
  }

  async downloadImage(
    candidate: RawImageSearchCandidate,
    signal?: AbortSignal,
  ): Promise<DownloadedImageBinary> {
    const urls = [candidate.downloadUrl];
    if (candidate.fallbackDownloadUrl) {
      urls.push(candidate.fallbackDownloadUrl);
    }

    let lastError: unknown;
    for (const targetUrl of urls) {
      try {
        return await this.fetchAndValidateImage(targetUrl, candidate, signal);
      } catch (error) {
        if (signal?.aborted) throw error;
        lastError = error;
      }
    }

    throw lastError instanceof Error ? lastError : new Error('BochaImageDownloadFailed');
  }

  private async fetchAndValidateImage(
    rawUrl: string,
    candidate: RawImageSearchCandidate,
    signal?: AbortSignal,
  ): Promise<DownloadedImageBinary> {
    const parsedUrl = parseSafeHttpUrl(rawUrl);
    if (!parsedUrl) {
      throw new Error('BochaBlockedUrl');
    }

    const headers: Record<string, string> = {
      Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
      'User-Agent': 'Mozilla/5.0 (compatible; HarnessAgentImageFetcher/1.0)',
    };
    if (candidate.referer) {
      headers.Referer = candidate.referer;
    }

    const response = await fetch(parsedUrl, {
      method: 'GET',
      headers,
      signal: combineTimeoutSignal(IMAGE_SEARCH_LIMITS.downloadTimeoutMs, signal),
    });

    if (!response.ok) {
      throw new Error(`BochaImageDownloadFailed:${response.status}`);
    }

    const contentLengthHeader = response.headers.get('content-length');
    if (contentLengthHeader) {
      const declaredBytes = Number(contentLengthHeader);
      if (Number.isFinite(declaredBytes) && declaredBytes > IMAGE_SEARCH_LIMITS.maxImageBytes) {
        throw new Error('BochaImageTooLarge');
      }
    }

    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg';
    if (
      !contentType.startsWith('image/') ||
      contentType.includes('svg') ||
      contentType.includes('gif')
    ) {
      throw new Error(`BochaUnexpectedContentType:${contentType}`);
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    if (buffer.byteLength < MIN_BYTE_SIZE) {
      throw new Error('BochaImageTooSmallBytes');
    }
    if (buffer.byteLength > IMAGE_SEARCH_LIMITS.maxImageBytes) {
      throw new Error('BochaImageTooLarge');
    }

    const metadata = await sharp(buffer).metadata();
    const width = metadata.width ?? 0;
    const height = metadata.height ?? 0;
    if (width < MIN_WIDTH || height < MIN_HEIGHT) {
      throw new Error(`BochaImageTooSmallDimensions:${width}x${height}`);
    }
    if (!matchesOrientation(width, height, candidate.requestedOrientation)) {
      throw new Error(`BochaImageOrientationMismatch:${width}x${height}`);
    }

    return { buffer, contentType, width, height };
  }
}
