import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ENV_KEYS } from '../bootstrap/env.constants';
import type { SearchProvider, SearchToolResult } from '@harness/agent-protocol';
import { BochaSearchProvider } from './bocha-search.provider';
import { SEARCH_LIMITS } from './search.constants';
import { SerperSearchProvider } from './serper-search.provider';

@Injectable()
export class SearchService {
  private activeSearches = 0;
  private readonly waiters: Array<() => void> = [];
  private readonly cooldownUntil = new Map<SearchProvider, number>();

  constructor(
    private readonly config: ConfigService,
    private readonly bocha: BochaSearchProvider,
    private readonly serper: SerperSearchProvider,
  ) {}

  // 返回已配置完整的主备供应商列表：主供应商优先，若另一供应商也配置了密钥则作为自动 Fallback。
  configuredProviders(): SearchProvider[] {
    const primary = this.config.get<SearchProvider>(ENV_KEYS.searchProvider);
    if (!primary) return [];

    const hasBocha = Boolean(this.config.get<string>(ENV_KEYS.bochaSearchApiKey));
    const hasSerper = Boolean(this.config.get<string>(ENV_KEYS.serperSearchApiKey));
    const candidates: SearchProvider[] =
      primary === 'bocha' ? ['bocha', 'serp'] : primary === 'serp' ? ['serp', 'bocha'] : [];

    return candidates.filter((provider) => (provider === 'bocha' ? hasBocha : hasSerper));
  }

  // 仅在至少一个有效供应商及其密钥齐全时向模型开放搜索能力。
  isEnabled(): boolean {
    return this.configuredProviders().length > 0;
  }

  // 带全局并发上限与主备冷却自动 Fallback 的网页搜索入口。
  async search(query: string, signal?: AbortSignal): Promise<SearchToolResult> {
    const providers = this.configuredProviders();
    if (!providers.length) {
      throw new Error('SearchProviderNotConfigured');
    }

    const release = await this.acquireSlot(signal);
    try {
      const ordered = this.orderByHealth(providers);
      let lastError: unknown;
      for (const provider of ordered) {
        try {
          const result = await this.dispatch(provider, query, signal);
          this.cooldownUntil.delete(provider);
          return result;
        } catch (error) {
          if (signal?.aborted) throw error;
          this.cooldownUntil.set(provider, Date.now() + SEARCH_LIMITS.providerCooldownMs);
          lastError = error;
        }
      }
      throw lastError;
    } finally {
      release();
    }
  }

  private orderByHealth(providers: readonly SearchProvider[]): SearchProvider[] {
    const now = Date.now();
    const healthy: SearchProvider[] = [];
    const cooling: SearchProvider[] = [];
    for (const provider of providers) {
      const until = this.cooldownUntil.get(provider);
      if (until !== undefined && until > now) {
        cooling.push(provider);
      } else {
        healthy.push(provider);
      }
    }
    return [...healthy, ...cooling];
  }

  private dispatch(
    provider: SearchProvider,
    query: string,
    signal?: AbortSignal,
  ): Promise<SearchToolResult> {
    if (provider === 'bocha') return this.bocha.search({ query }, signal);
    return this.serper.search({ query }, signal);
  }

  private async acquireSlot(signal?: AbortSignal): Promise<() => void> {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    while (this.activeSearches >= SEARCH_LIMITS.maxConcurrency) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          const index = this.waiters.indexOf(wake);
          if (index >= 0) this.waiters.splice(index, 1);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        const wake = () => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        };
        signal?.addEventListener('abort', onAbort, { once: true });
        this.waiters.push(wake);
      });
    }
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    this.activeSearches += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.activeSearches -= 1;
      this.waiters.shift()?.();
    };
  }
}
