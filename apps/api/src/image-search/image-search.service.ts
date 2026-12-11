import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type {
  ImageSearchOrientation,
  ImageSearchResultItem,
  ImageSearchToolResult,
} from '@harness/agent-protocol';
import { ENV_DEFAULTS, ENV_KEYS } from '../bootstrap/env.constants';
import { runWithConcurrencyLimit } from '../agent-runtime/tool-batch-scheduler';
import { ImageMediaCacheService } from './image-media-cache.service';
import { IMAGE_SEARCH_LIMITS, IMAGE_SEARCH_PROVIDERS_TOKEN } from './image-search.constants';
import type { ImageSearchProviderAdapter, RawImageSearchCandidate } from './image-search.types';

const CJK_QUERY_RE = /[\u4e00-\u9fff]/;

export type ImageSearchRequest = {
  query: string;
  orientation?: ImageSearchOrientation;
  color?: string;
  count?: number;
};

type CachedSearchEntry = {
  expiresAt: number;
  value: ImageSearchToolResult;
};

@Injectable()
export class ImageSearchService {
  private readonly logger = new Logger(ImageSearchService.name);
  private readonly queryCache = new Map<string, CachedSearchEntry>();

  constructor(
    private readonly config: ConfigService,
    private readonly mediaCache: ImageMediaCacheService,
    @Inject(IMAGE_SEARCH_PROVIDERS_TOKEN)
    private readonly providers: readonly ImageSearchProviderAdapter[],
  ) {}

  listEnabledProviders(): ImageSearchProviderAdapter[] {
    const raw =
      this.config.get<string>(ENV_KEYS.imageSearchProviders) ?? ENV_DEFAULTS.imageSearchProviders;
    const requested = raw
      .split(',')
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean);

    const byName = new Map(this.providers.map((p) => [p.name.toLowerCase(), p] as const));
    const enabled: ImageSearchProviderAdapter[] = [];
    const seen = new Set<string>();

    for (const name of requested) {
      if (seen.has(name)) continue;
      const provider = byName.get(name);
      if (provider?.isConfigured()) {
        enabled.push(provider);
        seen.add(name);
      }
    }

    return enabled;
  }

  isEnabled(): boolean {
    return this.listEnabledProviders().length > 0;
  }

  async search(
    request: ImageSearchRequest,
    signal?: AbortSignal,
  ): Promise<ImageSearchToolResult> {
    const enabledProviders = this.listEnabledProviders();
    if (enabledProviders.length === 0) {
      throw new Error('ImageSearchProviderNotConfigured');
    }

    const query = request.query.trim();
    const orderedProviders = this.prioritizeProvidersForQuery(enabledProviders, query);
    const count = Math.min(
      Math.max(request.count ?? IMAGE_SEARCH_LIMITS.defaultCount, 1),
      IMAGE_SEARCH_LIMITS.maxCount,
    );
    const cacheKey = this.buildCacheKey(
      orderedProviders.map((p) => p.name),
      query,
      request.orientation,
      request.color,
      count,
    );
    const cached = this.getCachedResult(cacheKey);
    if (cached) {
      return cached;
    }

    const providerByName = new Map(orderedProviders.map((p) => [p.name, p] as const));
    const collectedCandidates: RawImageSearchCandidate[] = [];
    const seenCandidateKeys = new Set<string>();
    const usedProviders: string[] = [];
    let succeededProviderCount = 0;
    let lastError: unknown;

    for (const provider of orderedProviders) {
      if (signal?.aborted) {
        throw signal.reason ?? new Error('Aborted');
      }
      if (collectedCandidates.length >= count * 2) {
        break;
      }

      try {
        const candidates = await provider.search(
          {
            query,
            orientation: request.orientation,
            color: request.color,
            count,
          },
          signal,
        );
        succeededProviderCount += 1;
        let addedFromProvider = 0;

        for (const candidate of candidates) {
          const dedupKey = `${candidate.provider}:${candidate.externalId}`;
          if (seenCandidateKeys.has(dedupKey)) continue;
          seenCandidateKeys.add(dedupKey);
          collectedCandidates.push(candidate);
          addedFromProvider += 1;
        }

        if (addedFromProvider > 0 && !usedProviders.includes(provider.name)) {
          usedProviders.push(provider.name);
        }

        // 当前主源已提供足够候选（含冗余备选）时不再继续打次级源，节省外部配额。
        if (collectedCandidates.length >= count + 2) {
          break;
        }
      } catch (error) {
        if (signal?.aborted) {
          throw error;
        }
        lastError = error;
        this.logger.warn(
          `图片搜索 Provider 失败 | provider=${provider.name} error=${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    if (succeededProviderCount === 0 && lastError) {
      throw lastError;
    }

    const candidatesToDownload = collectedCandidates.slice(
      0,
      Math.min(collectedCandidates.length, Math.max(count * 3, 10)),
    );
    const downloadResults = await runWithConcurrencyLimit(
      candidatesToDownload,
      IMAGE_SEARCH_LIMITS.downloadConcurrency,
      async (candidate) => {
        const provider = providerByName.get(candidate.provider);
        if (!provider) return null;
        try {
          const asset = await this.mediaCache.ensureCached(
            candidate,
            (c, sig) => provider.downloadImage(c, sig),
            signal,
          );
          const width = asset.width ?? candidate.width;
          const height = asset.height ?? candidate.height;
          if (!width || width <= 0 || !height || height <= 0) {
            return null;
          }
          const item: ImageSearchResultItem = {
            id: `${candidate.provider}-${candidate.externalId}`,
            provider: candidate.provider,
            url: asset.publicUrl,
            ...(candidate.sourceUrl ? { sourceUrl: candidate.sourceUrl } : {}),
            width,
            height,
            ...(candidate.avgColor ? { avgColor: candidate.avgColor } : {}),
            ...(candidate.alt ? { alt: candidate.alt } : {}),
            ...(candidate.photographer ? { photographer: candidate.photographer } : {}),
            ...(candidate.photographerUrl ? { photographerUrl: candidate.photographerUrl } : {}),
          };
          return item;
        } catch (error) {
          if (signal?.aborted) {
            throw error;
          }
          this.logger.warn(
            `图片缓存下载失败 | id=${candidate.provider}:${candidate.externalId} error=${error instanceof Error ? error.message : String(error)}`,
          );
          return null;
        }
      },
    );

    const results = downloadResults
      .filter((item): item is ImageSearchResultItem => item !== null)
      .slice(0, count);

    const finalResult: ImageSearchToolResult = {
      query,
      providers: usedProviders.length > 0 ? usedProviders : orderedProviders.map((p) => p.name),
      results,
    };

    if (results.length > 0) {
      this.setCachedResult(cacheKey, finalResult);
    }

    return finalResult;
  }

  // 中文实体/国内景点/美食等查询优先走 Bocha，英文摄影氛围词保持配置顺序（Pexels/Pixabay 优先）。
  private prioritizeProvidersForQuery(
    enabledProviders: ImageSearchProviderAdapter[],
    query: string,
  ): ImageSearchProviderAdapter[] {
    if (!CJK_QUERY_RE.test(query)) return enabledProviders;
    const bocha = enabledProviders.find((p) => p.name === 'bocha');
    if (!bocha) return enabledProviders;
    return [bocha, ...enabledProviders.filter((p) => p.name !== 'bocha')];
  }

  private buildCacheKey(
    providers: string[],
    query: string,
    orientation: ImageSearchOrientation | undefined,
    color: string | undefined,
    count: number,
  ): string {
    return JSON.stringify({
      providers,
      query: query.toLowerCase(),
      orientation: orientation ?? '',
      color: color?.toLowerCase() ?? '',
      count,
    });
  }

  private getCachedResult(key: string): ImageSearchToolResult | null {
    const entry = this.queryCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.queryCache.delete(key);
      return null;
    }
    return entry.value;
  }

  private setCachedResult(key: string, value: ImageSearchToolResult): void {
    if (this.queryCache.size >= IMAGE_SEARCH_LIMITS.searchCacheMaxEntries) {
      const oldestKey = this.queryCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.queryCache.delete(oldestKey);
      }
    }
    this.queryCache.set(key, {
      expiresAt: Date.now() + IMAGE_SEARCH_LIMITS.searchCacheTtlMs,
      value,
    });
  }
}
