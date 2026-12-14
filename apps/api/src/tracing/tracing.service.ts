import {
  Inject,
  Injectable,
  Logger,
  Optional,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  context as otelContext,
  SpanStatusCode,
  trace,
  type Span,
  type Tracer,
} from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  BatchSpanProcessor,
  NodeTracerProvider,
  type SpanProcessor,
} from '@opentelemetry/sdk-trace-node';
import { ENV_DEFAULTS, ENV_KEYS } from '../bootstrap/env.constants';
import { describeLogError } from '../shared/logging.utils';
import {
  truncateForTrace,
  type TraceAttributes,
  type TraceAttributeValue,
} from './tracing.sanitize';

const SHUTDOWN_TIMEOUT_MS = 3_000;
const EXPORT_TIMEOUT_MS = 3_000;
const BATCH_MAX_QUEUE_SIZE = 512;
const BATCH_SCHEDULED_DELAY_MS = 1_000;

export interface TracingServiceOptions {
  enabled: boolean;
  endpoint?: string;
  serviceName?: string;
  projectName?: string;
  captureContent?: boolean;
  maxAttrChars?: number;
  spanProcessor?: SpanProcessor;
}

function cleanAttributes(attributes?: TraceAttributes): Record<string, TraceAttributeValue> {
  if (!attributes) return {};
  const result: Record<string, TraceAttributeValue> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value !== undefined) result[key] = value;
  }
  return result;
}

@Injectable()
export class TracingService implements OnModuleDestroy {
  private readonly logger = new Logger(TracingService.name);
  private readonly enabled: boolean;
  private readonly captureContent: boolean;
  private readonly maxChars: number;
  private readonly provider?: NodeTracerProvider;
  private readonly tracer?: Tracer;
  private readonly contextManager?: AsyncLocalStorageContextManager;

  constructor(@Optional() @Inject(ConfigService) config?: ConfigService) {
    const enabled = config?.get<boolean>(ENV_KEYS.otelTracingEnabled) ?? false;
    const endpoint =
      config?.get<string>(ENV_KEYS.otelExporterOtlpEndpoint) ??
      ENV_DEFAULTS.otelExporterOtlpEndpoint;
    const serviceName =
      config?.get<string>(ENV_KEYS.otelServiceName) ?? ENV_DEFAULTS.otelServiceName;
    const projectName =
      config?.get<string>(ENV_KEYS.otelTraceProjectName) ?? ENV_DEFAULTS.otelTraceProjectName;
    const captureContent = config?.get<boolean>(ENV_KEYS.otelTraceCaptureContent) ?? true;
    const maxAttrChars =
      config?.get<number>(ENV_KEYS.otelTraceMaxAttrChars) ?? ENV_DEFAULTS.otelTraceMaxAttrChars;

    this.enabled = enabled;
    this.captureContent = captureContent;
    this.maxChars = maxAttrChars;

    if (!enabled) return;

    const processor = new BatchSpanProcessor(
      new OTLPTraceExporter({
        url: endpoint,
        timeoutMillis: EXPORT_TIMEOUT_MS,
      }),
      {
        maxQueueSize: BATCH_MAX_QUEUE_SIZE,
        scheduledDelayMillis: BATCH_SCHEDULED_DELAY_MS,
      },
    );

    const contextManager = new AsyncLocalStorageContextManager().enable();
    const provider = new NodeTracerProvider({
      resource: resourceFromAttributes({
        'service.name': serviceName,
        'openinference.project.name': projectName,
      }),
      spanProcessors: [processor],
    });
    provider.register({ contextManager });

    this.contextManager = contextManager;
    this.provider = provider;
    this.tracer = provider.getTracer(serviceName);
    this.logger.log(
      `OpenTelemetry 追踪已启用 | project=${projectName} | endpoint=${endpoint} | captureContent=${captureContent}`,
    );
  }

  /**
   * 仅供单元测试创建隔离的 TracingService 实例（不修改全局 context/tracer）。
   */
  static createForTest(options: TracingServiceOptions): TracingService {
    const instance = Object.create(TracingService.prototype) as TracingService;
    Object.assign(instance, {
      logger: new Logger(TracingService.name),
      enabled: options.enabled,
      captureContent: options.captureContent ?? true,
      maxChars: options.maxAttrChars ?? ENV_DEFAULTS.otelTraceMaxAttrChars,
    });
    if (!options.enabled) return instance;

    const serviceName = options.serviceName ?? ENV_DEFAULTS.otelServiceName;
    const projectName = options.projectName ?? ENV_DEFAULTS.otelTraceProjectName;
    const contextManager = new AsyncLocalStorageContextManager().enable();
    const provider = new NodeTracerProvider({
      resource: resourceFromAttributes({
        'service.name': serviceName,
        'openinference.project.name': projectName,
      }),
      spanProcessors: options.spanProcessor ? [options.spanProcessor] : [],
    });
    otelContext.setGlobalContextManager(contextManager);
    Object.assign(instance, {
      contextManager,
      provider,
      tracer: provider.getTracer(serviceName),
    });
    return instance;
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  shouldCaptureContent(): boolean {
    return this.enabled && this.captureContent;
  }

  maxAttrChars(): number {
    return this.maxChars;
  }

  sanitize(value: unknown): string {
    return truncateForTrace(value, this.maxChars);
  }

  setAttributes(span: Span | undefined, attributes: TraceAttributes): void {
    if (!span || !this.enabled) return;
    const cleaned = cleanAttributes(attributes);
    if (Object.keys(cleaned).length > 0) span.setAttributes(cleaned);
  }

  startSpan(name: string, attributes?: TraceAttributes): Span | undefined {
    if (!this.enabled || !this.tracer) return undefined;
    return this.tracer.startSpan(
      name,
      { attributes: cleanAttributes(attributes) },
      otelContext.active(),
    );
  }

  async withSpan<T>(
    name: string,
    attributes: TraceAttributes,
    fn: (span?: Span) => Promise<T>,
  ): Promise<T> {
    if (!this.enabled || !this.tracer) {
      return fn(undefined);
    }

    const span = this.tracer.startSpan(
      name,
      { attributes: cleanAttributes(attributes) },
      otelContext.active(),
    );
    const activeContext = trace.setSpan(otelContext.active(), span);

    try {
      return await otelContext.with(activeContext, () => fn(span));
    } catch (error) {
      span.recordException(error instanceof Error ? error : new Error(String(error)));
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.message : String(error),
      });
      throw error;
    } finally {
      span.end();
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.provider) return;
    try {
      await Promise.race([
        this.provider.shutdown(),
        new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_TIMEOUT_MS)),
      ]);
      this.contextManager?.disable();
    } catch (error) {
      this.logger.warn(`OpenTelemetry 关闭刷盘异常 | 原因=${describeLogError(error)}`);
    }
  }
}
