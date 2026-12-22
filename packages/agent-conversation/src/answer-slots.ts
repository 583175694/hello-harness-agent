import type { MessageWidget } from '@harness/agent-protocol';

export type AnswerSlotPart =
  | { kind: 'text'; content: string }
  | { kind: 'slot'; id: string };

const SLOT_PREFIXES = ['[[slot:', '[[chart:'] as const;
const SLOT_LINE_PATTERN = /^\[\[(?:slot|chart):([\w.-]+)\]\]$/;
const INLINE_SLOT_PATTERN = /\[\[(?:slot|chart):[^\]]*\]\]/g;
const TRAILING_SLOT_PATTERN = /\[\[(?:slot|chart):[^\]]*\]?$/;

function isSlotPrefix(trimmed: string): boolean {
  return SLOT_PREFIXES.some((prefix) => prefix.startsWith(trimmed));
}

// Markers are standalone lines. A trailing partial line cannot be mounted until
// newline or end of stream. Never reinterpret a fenced or indented code example as a slot.
export function parseAnswerSlots(
  text: string,
  widgets: ReadonlyArray<MessageWidget>,
  phase: 'pending' | 'streaming' | 'complete' | 'stopped' | 'process',
): AnswerSlotPart[] {
  const widgetMap = new Map<string, MessageWidget>();
  for (const widget of widgets) {
    widgetMap.set(widget.id, widget);
  }
  const parts: AnswerSlotPart[] = [];
  const seen = new Set<string>();
  const lines = text.split(/\r?\n/);
  let buffer: string[] = [];
  let fence = '';

  function flush() {
    const content = buffer.join('\n').trimEnd();
    if (content.trim()) parts.push({ kind: 'text', content });
    buffer = [];
  }

  for (const [i, line] of lines.entries()) {
    const delimiter = /^ {0,3}([`]{3,}|~{3,})(.*)$/.exec(line);
    if (fence || delimiter) {
      if (delimiter) {
        const token = delimiter[1]!;
        if (!fence) fence = token;
        else if (token.startsWith(fence) && !delimiter[2]?.trim()) fence = '';
      }
      buffer.push(line);
      continue;
    }
    if (/^(?: {4}|\t)/.test(line)) {
      buffer.push(line);
      continue;
    }
    const trimmed = line.trim();
    const tail = i === lines.length - 1;
    if (SLOT_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
      // 工具轮次尚未定性时只隐藏插槽标记，后续正文仍要持续显示。
      if (phase === 'pending') {
        buffer.push('');
        continue;
      }
      if (tail && phase === 'streaming') break;
      const id = SLOT_LINE_PATTERN.exec(trimmed)?.[1];
      if (!id && trimmed.includes(']]')) {
        buffer.push(line.replace(INLINE_SLOT_PATTERN, ''));
      }
      if (id && phase !== 'process' && widgetMap.has(id) && !seen.has(id)) {
        flush();
        parts.push({ kind: 'slot', id });
        seen.add(id);
      }
      continue;
    }
    if (
      tail &&
      trimmed &&
      isSlotPrefix(trimmed) &&
      (phase !== 'complete' || trimmed.startsWith('[['))
    ) {
      break;
    }
    // Misplaced inline references have no block boundary. Strip just the token,
    // leaving prose and literal code examples intact.
    if (line.includes('[[') && !line.includes('`')) {
      const clean = line.replace(INLINE_SLOT_PATTERN, '');
      buffer.push(clean.replace(TRAILING_SLOT_PATTERN, ''));
    } else {
      buffer.push(line);
    }
  }
  flush();

  if (phase === 'complete' && text.trim()) {
    const unused = [...widgetMap.values()];
    const appendWidgets = unused
      .filter((w) => !seen.has(w.id) && w.fallback?.placement === 'append')
      .sort((a, b) => (a.fallback?.priority ?? 100) - (b.fallback?.priority ?? 100));
    for (const widget of appendWidgets) {
      parts.push({ kind: 'slot', id: widget.id });
      seen.add(widget.id);
    }
    if (!seen.size && !parts.some((p) => p.kind === 'slot')) {
      const secondary = unused
        .filter((w) => w.fallback?.placement === 'append-if-empty')
        .sort((a, b) => (a.fallback?.priority ?? 100) - (b.fallback?.priority ?? 100))[0];
      if (secondary) {
        parts.push({ kind: 'slot', id: secondary.id });
      }
    }
  }
  return parts;
}

export function slotsToPlainText(
  text: string,
  widgets: ReadonlyArray<MessageWidget>,
): string {
  if (!text.includes('[[')) return text;
  const widgetMap = new Map(widgets.map((w) => [w.id, w]));
  return parseAnswerSlots(text, widgets, 'stopped')
    .map((part) => {
      if (part.kind === 'text') return part.content;
      const widget = widgetMap.get(part.id);
      return widget?.fallback?.text ?? `【${widget?.title ?? part.id}】`;
    })
    .join('\n');
}
