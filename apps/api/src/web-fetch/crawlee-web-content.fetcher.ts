import { Inject, Injectable, Optional } from '@nestjs/common';
import { Logger } from 'nestjs-pino';
import { AGENT_ERROR_CODES } from '@harness/agent-protocol';
import { describeLogError } from '../shared/logging.utils';
import { WEB_FETCH_POLICY } from './web-fetch.constants';
import { asWebFetchError, WebFetchError } from './web-fetch.error';
import { WebFetchUrlGuard } from './web-fetch-url.guard';
import { decodeResponseBody } from './response-body.decoder';
import { isPdfBuffer } from './pdf-content.extractor';
import type { GuardedWebUrl, WebFetchTransportResult } from './web-fetch.types';

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

@Injectable()
export class CrawleeWebContentFetcher {
  constructor(
    @Inject(WebFetchUrlGuard) private readonly guard: WebFetchUrlGuard,
    @Optional() @Inject(Logger) private readonly logger?: Logger,
  ) {}

  // 使用 Node 原生 fetch（undici）按并发上限抓取已通过初始校验的少量 URL，
  // 避免 @crawlee/http / got-scraping 在多 IP 超时目标上阻塞事件循环。
  async fetchAll(
    targets: GuardedWebUrl[],
    signal?: AbortSignal,
  ): Promise<{ results: WebFetchTransportResult[]; networkAttemptCount: number }> {
    if (signal?.aborted) throw this.cancelledError();
    if (!targets.length) return { results: [], networkAttemptCount: 0 };

    const results = new Array<WebFetchTransportResult>(targets.length);
    let networkAttemptCount = 0;
    let nextIndex = 0;
    const workerCount = Math.min(WEB_FETCH_POLICY.maxConcurrency, targets.length);

    const runWorker = async (): Promise<void> => {
      while (true) {
        if (signal?.aborted) throw this.cancelledError();
        const index = nextIndex;
        if (index >= targets.length) return;
        nextIndex += 1;
        const target = targets[index];
        if (!target) continue;

        for (let attempt = 0; attempt <= WEB_FETCH_POLICY.maxRequestRetries; attempt += 1) {
          if (signal?.aborted) throw this.cancelledError();
          networkAttemptCount += 1;
          try {
            results[index] = await this.fetchSingleTarget(target, signal);
            break;
          } catch (error) {
            if (signal?.aborted) throw this.cancelledError();
            const normalized = this.classifyError(error, signal);
            if (
              normalized.retryable &&
              attempt < WEB_FETCH_POLICY.maxRequestRetries &&
              !signal?.aborted
            ) {
              continue;
            }
            this.logger?.warn(
              `网页上游请求失败 | URL=${this.safeLogUrl(target.requestedUrl)} | 错误码=${normalized.code} | 上游原因=${describeLogError(error)}`,
              CrawleeWebContentFetcher.name,
            );
            results[index] = {
              status: 'failed',
              requestedUrl: target.requestedUrl,
              code: normalized.code,
              detail: normalized.message,
            };
            break;
          }
        }
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    if (signal?.aborted) throw this.cancelledError();

    return {
      results: results.map(
        (item, index) =>
          item ?? {
            status: 'failed',
            requestedUrl: targets[index]?.requestedUrl ?? '',
            code: AGENT_ERROR_CODES.fetchUpstreamFailed,
            detail: '网页读取未返回结果。',
          },
      ),
      networkAttemptCount,
    };
  }

  private async fetchSingleTarget(
    target: GuardedWebUrl,
    signal?: AbortSignal,
  ): Promise<WebFetchTransportResult> {
    let currentUrl = target.normalizedUrl;
    let redirects = 0;

    while (true) {
      if (signal?.aborted) throw this.cancelledError();
      const timeoutSignal = AbortSignal.timeout(WEB_FETCH_POLICY.transportTimeoutMs);
      const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

      const response = await fetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: requestSignal,
        headers: {
          accept:
            'text/html,application/xhtml+xml,application/pdf;q=0.9,application/json;q=0.8,text/plain;q=0.7',
          'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
          'user-agent': WEB_FETCH_POLICY.userAgent,
        },
      });

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get('location');
        await response.body?.cancel().catch(() => undefined);
        if (!location || redirects >= WEB_FETCH_POLICY.maxRedirects) {
          throw new WebFetchError(
            AGENT_ERROR_CODES.fetchRedirectNotAllowed,
            '网页重定向不符合安全策略。',
          );
        }
        const nextUrl = new URL(location, currentUrl).toString();
        if (currentUrl.startsWith('https:') && nextUrl.startsWith('http:')) {
          throw new WebFetchError(
            AGENT_ERROR_CODES.fetchRedirectNotAllowed,
            '网页重定向发生不安全的协议降级。',
          );
        }
        await this.guard.validate(nextUrl, true);
        currentUrl = nextUrl;
        redirects += 1;
        continue;
      }

      if (response.status === 429) {
        await response.body?.cancel().catch(() => undefined);
        throw new WebFetchError(
          AGENT_ERROR_CODES.fetchTooManyRequests,
          '网页来源暂时限制访问频率。',
        );
      }

      if (response.status >= 400) {
        await response.body?.cancel().catch(() => undefined);
        throw new WebFetchError(
          AGENT_ERROR_CODES.fetchUpstreamFailed,
          '网页来源返回不可用响应。',
          response.status >= 500,
          new Error(`HTTP ${response.status}`),
        );
      }

      const { type, charset } = this.parseContentType(response.headers.get('content-type'));
      const isPdfCandidate =
        type === 'application/pdf' ||
        (type === 'application/octet-stream' && /\.pdf(?:$|[?#])/iu.test(currentUrl));
      const maxBytes = isPdfCandidate
        ? WEB_FETCH_POLICY.maxPdfResponseBytes
        : WEB_FETCH_POLICY.maxResponseBytes;

      const declared = Number(response.headers.get('content-length') ?? 0);
      if (Number.isFinite(declared) && declared > maxBytes) {
        await response.body?.cancel().catch(() => undefined);
        throw new WebFetchError(
          AGENT_ERROR_CODES.fetchResponseTooLarge,
          '网页响应超过允许大小。',
        );
      }

      if (
        type !== 'application/pdf' &&
        type !== 'application/octet-stream' &&
        !WEB_FETCH_POLICY.allowedContentTypes.includes(
          type as (typeof WEB_FETCH_POLICY.allowedContentTypes)[number],
        )
      ) {
        await response.body?.cancel().catch(() => undefined);
        throw new WebFetchError(
          AGENT_ERROR_CODES.fetchUnsupportedContentType,
          '网页内容类型暂不支持。',
        );
      }

      const rawBuffer = await this.readBoundedBody(response, maxBytes);

      if (type === 'application/pdf' || type === 'application/octet-stream') {
        if (!isPdfBuffer(rawBuffer)) {
          throw new WebFetchError(
            AGENT_ERROR_CODES.fetchUnsupportedContentType,
            type === 'application/pdf'
              ? '网页响应不是有效的 PDF 文档。'
              : '网页内容类型暂不支持。',
          );
        }
        return {
          status: 'succeeded',
          content: {
            requestedUrl: target.requestedUrl,
            finalUrl: currentUrl,
            contentType: 'application/pdf',
            body: '',
            rawBuffer,
            retrievedAt: new Date().toISOString(),
          },
        };
      }

      const text = decodeResponseBody(rawBuffer, type, charset);
      if (!text.trim()) {
        throw new WebFetchError(AGENT_ERROR_CODES.fetchContentEmpty, '网页响应没有可用正文。');
      }
      const nulCount = Array.from(text).filter((character) => character === '\0').length;
      if (nulCount > Math.max(2, text.length * 0.01)) {
        throw new WebFetchError(
          AGENT_ERROR_CODES.fetchUnsupportedContentType,
          '网页响应不是可读取的文本内容。',
        );
      }
      return {
        status: 'succeeded',
        content: {
          requestedUrl: target.requestedUrl,
          finalUrl: currentUrl,
          contentType: type,
          body: text,
          retrievedAt: new Date().toISOString(),
        },
      };
    }
  }

  private async readBoundedBody(response: Response, maxBytes: number): Promise<Buffer> {
    if (!response.body) return Buffer.alloc(0);
    const reader = response.body.getReader();
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new WebFetchError(
          AGENT_ERROR_CODES.fetchResponseTooLarge,
          '网页响应超过允许大小。',
        );
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
    return Buffer.concat(chunks, totalBytes);
  }

  private parseContentType(header: string | null): { type: string; charset?: string } {
    if (!header) return { type: 'application/octet-stream' };
    const [rawType, ...params] = header.split(';');
    const type = rawType?.trim().toLowerCase() || 'application/octet-stream';
    let charset: string | undefined;
    for (const param of params) {
      const eqIndex = param.indexOf('=');
      if (eqIndex <= 0) continue;
      const key = param.slice(0, eqIndex).trim().toLowerCase();
      if (key !== 'charset') continue;
      const value = param.slice(eqIndex + 1).trim().replace(/^["']|["']$/g, '');
      if (value) charset = value;
      break;
    }
    return { type, ...(charset ? { charset } : {}) };
  }

  // 将网络和取消异常转换为稳定且不泄露上游细节的错误。
  private classifyError(error: unknown, signal?: AbortSignal): WebFetchError {
    if (signal?.aborted) return this.cancelledError();
    if (error instanceof WebFetchError) return error;
    const name = error instanceof Error ? error.name : '';
    const message = error instanceof Error ? error.message.toLowerCase() : '';
    if (name.includes('Timeout') || message.includes('timed out') || message.includes('timeout')) {
      return new WebFetchError(AGENT_ERROR_CODES.fetchTimeout, '网页读取超时。', true);
    }
    if (message.includes('redirect')) {
      return new WebFetchError(
        AGENT_ERROR_CODES.fetchRedirectNotAllowed,
        '网页重定向不符合安全策略。',
      );
    }
    if (message.includes('content-type') || message.includes('mime type')) {
      return new WebFetchError(
        AGENT_ERROR_CODES.fetchUnsupportedContentType,
        '网页内容类型暂不支持。',
      );
    }
    return asWebFetchError(error, AGENT_ERROR_CODES.fetchUpstreamFailed, '网页来源暂时无法读取。');
  }

  // 构造整个批次被调用方取消时使用的稳定异常。
  private cancelledError(): WebFetchError {
    return new WebFetchError(AGENT_ERROR_CODES.fetchCancelled, '网页读取已取消。');
  }

  // URL 查询参数可能携带令牌或用户输入，日志只保留站点与路径。
  private safeLogUrl(rawUrl: string): string {
    try {
      const url = new URL(rawUrl);
      return `${url.origin}${url.pathname}`;
    } catch {
      return '无效 URL';
    }
  }
}
