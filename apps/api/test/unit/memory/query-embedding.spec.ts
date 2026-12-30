import { expect, it, vi } from 'vitest';
import { queryEmbedding, type QueryEmbeddingCache } from '../../../src/memory/query-embedding';

it('evicts rejected queries, coalesces retries and isolates models, dimensions and runs', async () => {
  const embedQuery = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue([1]);
  const config = { embeddingModel: 'one', embeddingDimensions: 1 };
  const cache: QueryEmbeddingCache = new Map();
  const request = (target = cache) =>
    queryEmbedding({ embedQuery } as never, config as never, 'cost', {}, target);
  await expect(request()).rejects.toThrow('offline');
  expect(cache.size).toBe(0);
  await Promise.all([request(), request()]);
  expect(embedQuery).toHaveBeenCalledTimes(2);
  config.embeddingModel = 'two';
  await request();
  config.embeddingDimensions = 2;
  await request();
  await request(new Map());
  expect(embedQuery).toHaveBeenCalledTimes(5);
});
