export const IMAGE_SEARCH_PROVIDERS_TOKEN = Symbol('IMAGE_SEARCH_PROVIDERS_TOKEN');

export const IMAGE_MEDIA_ROUTE_PREFIX = '/api/media/images';

export const IMAGE_SEARCH_LIMITS = {
  queryMaxLength: 200,
  colorMaxLength: 32,
  defaultCount: 3,
  maxCount: 5,
  toolTimeoutMs: 25_000,
  providerTimeoutMs: 10_000,
  downloadTimeoutMs: 10_000,
  searchCacheTtlMs: 10 * 60_000,
  searchCacheMaxEntries: 200,
  maxImageBytes: 8 * 1024 * 1024,
  downloadConcurrency: 3,
} as const;
