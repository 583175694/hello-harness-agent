// OpenTelemetry 追踪属性脱敏、截断与 OpenInference 消息扁平化工具。

export type TraceAttributeValue = string | number | boolean;
export type TraceAttributes = Record<string, TraceAttributeValue | undefined>;

export interface TraceableToolCall {
  readonly id: string;
  readonly name: string;
  readonly arguments: string;
}

export interface TraceableMessage {
  readonly role: string;
  readonly content?: unknown;
  readonly reasoning?: string;
  readonly toolCalls?: readonly TraceableToolCall[];
  readonly toolCallId?: string;
}

const BEARER_PATTERN = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
const SK_KEY_PATTERN = /\bsk-[A-Za-z0-9_-]{12,}\b/g;
const SENSITIVE_JSON_FIELD_PATTERN =
  /("(?:api[_-]?key|secret|password|authorization|cookie|access[_-]?token|refresh[_-]?token|private[_-]?key)"\s*:\s*")([^"]*)(")/gi;
const SENSITIVE_KV_PATTERN =
  /(\b(?:api[_-]?key|secret|password|authorization|cookie|access[_-]?token|refresh[_-]?token)\s*=\s*)([^\s,;]+)/gi;

export function redactSecrets(text: string): string {
  return text
    .replace(BEARER_PATTERN, '$1[REDACTED]')
    .replace(SK_KEY_PATTERN, '[REDACTED]')
    .replace(SENSITIVE_JSON_FIELD_PATTERN, '$1[REDACTED]$3')
    .replace(SENSITIVE_KV_PATTERN, '$1[REDACTED]');
}

function safeStringify(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value === undefined) return '';
  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export function truncateForTrace(value: unknown, maxChars: number): string {
  const limit = Math.max(64, Math.trunc(maxChars));
  const redacted = redactSecrets(safeStringify(value));
  if (redacted.length <= limit) return redacted;
  return `${redacted.slice(0, limit)}...[truncated total=${redacted.length}]`;
}

export function flattenOpenInferenceMessages(
  prefix: 'llm.input_messages' | 'llm.output_messages',
  messages: readonly TraceableMessage[],
  maxChars: number,
): Record<string, string> {
  const attrs: Record<string, string> = {};
  messages.forEach((message, index) => {
    const base = `${prefix}.${index}.message`;
    attrs[`${base}.role`] = message.role;
    if (message.content !== undefined && message.content !== null && message.content !== '') {
      attrs[`${base}.content`] = truncateForTrace(message.content, maxChars);
    }
    if (message.reasoning) {
      attrs[`${base}.reasoning`] = truncateForTrace(message.reasoning, maxChars);
    }
    if (message.toolCallId) {
      attrs[`${base}.tool_call_id`] = message.toolCallId;
    }
    if (message.toolCalls?.length) {
      message.toolCalls.forEach((call, callIndex) => {
        const callBase = `${base}.tool_calls.${callIndex}.tool_call`;
        attrs[`${callBase}.id`] = call.id;
        attrs[`${callBase}.function.name`] = call.name;
        attrs[`${callBase}.function.arguments`] = truncateForTrace(call.arguments, maxChars);
      });
    }
  });
  return attrs;
}
