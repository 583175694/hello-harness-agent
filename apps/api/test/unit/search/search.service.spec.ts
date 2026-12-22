import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConfigService } from '@nestjs/config';
import { ENV_KEYS } from '../../../src/bootstrap/env.constants';
import type { BochaSearchProvider } from '../../../src/search/bocha-search.provider';
import { SEARCH_LIMITS } from '../../../src/search/search.constants';
import { SearchService } from '../../../src/search/search.service';
import type { SerperSearchProvider } from '../../../src/search/serper-search.provider';

function makeConfig(values: Record<string, string | undefined>): ConfigService {
  return {
    get: vi.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

describe('SearchService', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reports enabled only when primary SEARCH_PROVIDER and at least one configured key exist', () => {
    const disabled = new SearchService(
      makeConfig({}),
      {} as BochaSearchProvider,
      {} as SerperSearchProvider,
    );
    expect(disabled.isEnabled()).toBe(false);

    const enabled = new SearchService(
      makeConfig({
        [ENV_KEYS.searchProvider]: 'bocha',
        [ENV_KEYS.bochaSearchApiKey]: 'bocha-key',
      }),
      {} as BochaSearchProvider,
      {} as SerperSearchProvider,
    );
    expect(enabled.isEnabled()).toBe(true);
    expect(enabled.configuredProviders()).toEqual(['bocha']);
  });

  it('falls back from primary provider to secondary provider and respects cooldown', async () => {
    const bocha = {
      search: vi.fn().mockRejectedValue(new Error('HTTP 429 rate limited')),
    } as unknown as BochaSearchProvider;
    const serper = {
      search: vi.fn().mockResolvedValue({
        query: 'test',
        provider: 'serp',
        results: [],
      }),
    } as unknown as SerperSearchProvider;

    const service = new SearchService(
      makeConfig({
        [ENV_KEYS.searchProvider]: 'bocha',
        [ENV_KEYS.bochaSearchApiKey]: 'bocha-key',
        [ENV_KEYS.serperSearchApiKey]: 'serper-key',
      }),
      bocha,
      serper,
    );

    const first = await service.search('test');
    expect(first.provider).toBe('serp');
    expect(bocha.search).toHaveBeenCalledTimes(1);
    expect(serper.search).toHaveBeenCalledTimes(1);

    // During cooldown window, bocha is skipped and serper is called directly.
    const second = await service.search('test-2');
    expect(second.provider).toBe('serp');
    expect(bocha.search).toHaveBeenCalledTimes(1);
    expect(serper.search).toHaveBeenCalledTimes(2);
  });

  it('does not fall back when request is aborted', async () => {
    const controller = new AbortController();
    const bocha = {
      search: vi.fn().mockImplementation(async () => {
        controller.abort();
        throw new DOMException('Aborted', 'AbortError');
      }),
    } as unknown as BochaSearchProvider;
    const serper = {
      search: vi.fn(),
    } as unknown as SerperSearchProvider;

    const service = new SearchService(
      makeConfig({
        [ENV_KEYS.searchProvider]: 'bocha',
        [ENV_KEYS.bochaSearchApiKey]: 'bocha-key',
        [ENV_KEYS.serperSearchApiKey]: 'serper-key',
      }),
      bocha,
      serper,
    );

    await expect(service.search('test', controller.signal)).rejects.toThrow();
    expect(serper.search).not.toHaveBeenCalled();
  });

  it('limits concurrent search requests according to SEARCH_LIMITS.maxConcurrency', async () => {
    let active = 0;
    let peak = 0;
    const bocha = {
      search: vi.fn(async ({ query }: { query: string }) => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 20));
        active -= 1;
        return { query, provider: 'bocha' as const, results: [] };
      }),
    } as unknown as BochaSearchProvider;
    const serper = { search: vi.fn() } as unknown as SerperSearchProvider;

    const service = new SearchService(
      makeConfig({
        [ENV_KEYS.searchProvider]: 'bocha',
        [ENV_KEYS.bochaSearchApiKey]: 'bocha-key',
      }),
      bocha,
      serper,
    );

    const results = await Promise.all([
      service.search('q1'),
      service.search('q2'),
      service.search('q3'),
      service.search('q4'),
      service.search('q5'),
      service.search('q6'),
    ]);

    expect(peak).toBeLessThanOrEqual(SEARCH_LIMITS.maxConcurrency);
    expect(peak).toBeGreaterThan(1);
    expect(results).toHaveLength(6);
  });
});
