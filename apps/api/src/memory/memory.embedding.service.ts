import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { describeLogError } from '../shared/logging.utils';
import { UsageService } from '../usage/usage.service';
import { MEMORY_LIMITS } from './memory.constants';
import { MemoryConfigService } from './memory.config';
import { buildMemoryDocumentText, deterministicEmbedding } from './memory.utils';

export type EmbeddingUsageContext = {
  userId?: string;
  sessionId?: string;
  runId?: string;
};

type EmbeddingResponse = {
  data?: Array<{ embedding?: number[] }>;
  usage?: {
    prompt_tokens?: number;
    total_tokens?: number;
  };
};

@Injectable()
export class MemoryEmbeddingService {
  private readonly logger = new Logger(MemoryEmbeddingService.name);
  private consecutiveQueryFailures = 0;
  private queryCircuitOpenUntil = 0;

  constructor(
    @Inject(MemoryConfigService) private readonly config: MemoryConfigService,
    @Optional() @Inject(UsageService) private readonly usage?: UsageService,
  ) {}

  async embedDocument(
    title: string,
    summary: string,
    usageContext?: EmbeddingUsageContext,
  ): Promise<number[]> {
    return this.embedText(buildMemoryDocumentText(title, summary), { usageContext });
  }

  /** 在线检索专用：紧超时（2.5s）+ 连续失败轻量熔断（60s 冷却），避免服务未启时阻塞首字。 */
  async embedQuery(text: string, usageContext?: EmbeddingUsageContext): Promise<number[]> {
    const now = Date.now();
    if (now < this.queryCircuitOpenUntil) {
      throw new Error('EMBED_CIRCUIT_OPEN');
    }
    try {
      const vector = await this.embedText(text, {
        timeoutMs: MEMORY_LIMITS.queryEmbeddingTimeoutMs,
        usageContext,
      });
      this.consecutiveQueryFailures = 0;
      this.queryCircuitOpenUntil = 0;
      return vector;
    } catch (error) {
      this.consecutiveQueryFailures += 1;
      if (this.consecutiveQueryFailures >= MEMORY_LIMITS.queryEmbedCircuitFailureThreshold) {
        this.queryCircuitOpenUntil = Date.now() + MEMORY_LIMITS.queryEmbedCircuitCooldownMs;
        this.logger.warn(
          `memory.query_embed.circuit_open | 连续失败=${this.consecutiveQueryFailures} | 冷却=${MEMORY_LIMITS.queryEmbedCircuitCooldownMs}ms`,
        );
      }
      throw error;
    }
  }

  async embedText(
    text: string,
    options?: { timeoutMs?: number; usageContext?: EmbeddingUsageContext },
  ): Promise<number[]> {
    const mode = this.config.resolveEmbeddingMode();
    const dimensions = this.config.embeddingDimensions;
    if (mode === 'deterministic_dev') {
      return deterministicEmbedding(text, dimensions);
    }
    const baseUrl = this.config.embeddingBaseUrl;
    const apiKey = this.config.embeddingApiKey;
    if (!baseUrl || !apiKey) {
      throw new Error('MEMORY_EMBEDDING_NOT_CONFIGURED');
    }
    const timeoutMs = options?.timeoutMs ?? this.config.embeddingTimeoutMs;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${baseUrl}/embeddings`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: this.config.embeddingModel,
          input: text,
          ...(this.config.embeddingRequestDimensions ? { dimensions } : {}),
        }),
        signal: controller.signal,
      });
      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        throw new Error(`EMBED_HTTP_${response.status}:${detail.slice(0, 200)}`);
      }
      const payload = (await response.json()) as EmbeddingResponse;
      const vector = payload.data?.[0]?.embedding;
      if (!vector?.length) {
        throw new Error('EMBED_INVALID_RESPONSE:empty');
      }
      if (vector.length !== dimensions) {
        throw new Error(
          `EMBED_INVALID_RESPONSE:dim=${vector.length},expected=${dimensions}`,
        );
      }
      if (options?.usageContext?.userId) {
        const promptTokens = payload.usage?.prompt_tokens ?? payload.usage?.total_tokens ?? 0;
        if (promptTokens > 0) {
          void this.usage?.record({
            userId: options.usageContext.userId,
            sessionId: options.usageContext.sessionId,
            runId: options.usageContext.runId,
            source: 'memory_embedding',
            provider: 'embedding',
            model: this.config.embeddingModel,
            promptTokens,
            completionTokens: 0,
            cachedTokens: 0,
            isEstimated: false,
          });
        }
      }
      return vector;
    } finally {
      clearTimeout(timeout);
    }
  }

  logQueryEmbedFailure(error: unknown): void {
    if (error instanceof Error && error.message === 'EMBED_CIRCUIT_OPEN') return;
    this.logger.warn(`memory.query_embed.failure | 原因=${describeLogError(error)}`);
  }
}
