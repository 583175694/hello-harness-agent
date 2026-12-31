import type { MemoryConfigService } from './memory.config';
import type { EmbeddingUsageContext, MemoryEmbeddingService } from './memory.embedding.service';

export type QueryEmbeddingCache = Map<string, Promise<number[]>>;

// Owned by one Run. A caller's timeout must not cancel another consumer's request.
export function queryEmbedding(
  service: MemoryEmbeddingService,
  config: MemoryConfigService,
  text: string,
  usage: EmbeddingUsageContext,
  cache?: QueryEmbeddingCache,
) {
  const query = text.trim();
  if (!cache) return service.embedQuery(query, usage);
  const key = JSON.stringify([config.embeddingModel, config.embeddingDimensions, query]);
  const existing = cache.get(key);
  if (existing) return existing;
  const pending = service.embedQuery(query, usage).catch((error) => {
    cache.delete(key);
    throw error;
  });
  cache.set(key, pending);
  return pending;
}
