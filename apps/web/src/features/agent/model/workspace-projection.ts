import type { ArtifactRef, PlanSnapshot } from '@harness/agent-protocol';
import type { SourceView, ToolCallView, WorkbenchState } from './types';
import { active, assignment, residents } from '../components/town/projection';
import { runOutputs } from './workbench-selection';
import { parseJsonPreviewText } from '../../../lib/parse-json-preview';

export type WebFetchOutcomeItem = {
  requestedUrl: string;
  status: 'succeeded' | 'failed' | 'skipped';
  title?: string;
  code?: string;
  detail?: string;
};

export type WorkspacePlanSummary = {
  status: WorkbenchState['activityStatus'];
  items: PlanSnapshot['plan'];
  completed: number;
  total: number;
};

export type WorkspaceDeskProjection = {
  runExecutions: ToolCallView[];
  live: boolean;
  runFailed: boolean;
  activeTools: ToolCallView[];
  failedTools: ToolCallView[];
  files: ArtifactRef[];
  plan?: WorkspacePlanSummary;
  searchQueries: string[];
  allSources: SourceView[];
  fetchedSources: SourceView[];
  failedFetchItems: WebFetchOutcomeItem[];
  computeTools: ToolCallView[];
  mcpTools: ToolCallView[];
  leadTools: ToolCallView[];
  deskTools: ToolCallView[];
  byResident: ToolCallView[][];
  totalDurationMs: number;
  totalDurationLabel: string;
  hasStructuredOutcomes: boolean;
};

const HOUSEKEEPING_TOOLS = new Set([
  'get_current_time',
  'tool_search',
  'deferred_search',
  'update_plan',
  'list_mcp_resources',
  'list_mcp_resource_templates',
]);

/** Strictly parse JSON preview text that starts with `{` or `[`. */
export function parseStrictJsonPreview(text: string | undefined): unknown {
  if (!text) return null;
  const trimmed = text.trimStart();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  const parsed = parseJsonPreviewText(text);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && '_unparsed' in parsed) {
    return null;
  }
  return parsed;
}

/** Normalize punctuation and whitespace when checking whether two tool detail strings duplicate. */
export function normalizeToolDetailText(text: string): string {
  return text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/：/g, ':')
    .replace(/，/g, ',')
    .replace(/（/g, '(')
    .replace(/）/g, ')')
    .replace(/\s*([:,·])\s*/g, '$1')
    .toLowerCase();
}

export type ToolDetailDisplay = {
  summaryText: string | null;
  plainPreviewText: string | null;
  isMultilinePreview: boolean;
  showInputDisclosure: boolean;
};

/** Resolve non-duplicated summary, plain preview, and input disclosure state for ToolDetailView. */
export function resolveToolDetailDisplay(
  tool: ToolCallView,
  options: {
    parsedJson: unknown;
    hasLinkedArtifact: boolean;
    hasMarket: boolean;
  },
): ToolDetailDisplay {
  const isInFlight =
    tool.status === 'running' || tool.status === 'pending' || tool.status === 'waiting';
  const rawPreview = tool.outputPreview?.trim() || '';
  const hasParsedJson = Boolean(options.parsedJson);
  const hasStructuredOutput = Boolean(
    hasParsedJson || rawPreview || options.hasLinkedArtifact || options.hasMarket,
  );
  const normalizedTitle = normalizeToolDetailText(tool.title || tool.toolName);
  const normalizedPreview = rawPreview ? normalizeToolDetailText(rawPreview) : '';
  const normalizedInput = tool.inputSummary?.trim()
    ? normalizeToolDetailText(tool.inputSummary)
    : '';

  const trimmedSummary = tool.outputSummary?.trim() || '';
  let candidate: string | null;
  if (trimmedSummary) {
    candidate = trimmedSummary;
  } else if (isInFlight && !hasStructuredOutput) {
    candidate = '执行中，结果尚未生成';
  } else if (!hasStructuredOutput) {
    candidate = tool.detail?.trim() || '已完成';
  } else {
    candidate = null;
  }

  let summaryText = candidate;
  if (summaryText) {
    const normalizedSummary = normalizeToolDetailText(summaryText);
    const matchesTitle = normalizedSummary === normalizedTitle;
    const isRawJsonAboveViewer = hasParsedJson && parseStrictJsonPreview(summaryText) !== null;
    const matchesPreview = Boolean(normalizedPreview) && normalizedSummary === normalizedPreview;
    const matchesInputWithOutput =
      hasStructuredOutput && Boolean(normalizedInput) && normalizedSummary === normalizedInput;
    const isGenericDoneWithOutput = hasStructuredOutput && summaryText === '已完成';
    if (
      matchesTitle ||
      isRawJsonAboveViewer ||
      matchesPreview ||
      matchesInputWithOutput ||
      isGenericDoneWithOutput
    ) {
      summaryText = null;
    }
  }

  let plainPreviewText: string | null = null;
  let isMultilinePreview = false;
  if (!hasParsedJson && rawPreview) {
    isMultilinePreview = tool.outputPreview!.includes('\n');
    if (
      !isMultilinePreview &&
      trimmedSummary &&
      normalizeToolDetailText(trimmedSummary) === normalizedPreview
    ) {
      plainPreviewText = trimmedSummary;
    } else {
      plainPreviewText = tool.outputPreview!;
    }
  }

  const showInputDisclosure = Boolean(
    normalizedInput &&
    tool.toolName !== 'bash' &&
    tool.toolName !== 'web_fetch' &&
    !normalizedTitle.includes(normalizedInput) &&
    (!summaryText || normalizeToolDetailText(summaryText) !== normalizedInput),
  );

  return {
    summaryText,
    plainPreviewText,
    isMultilinePreview,
    showInputDisclosure,
  };
}

/** Strictly scope sources to the given tool call without leaking global run sources. */
export function sourcesForTool(tool: ToolCallView, sources: SourceView[]): SourceView[] {
  return sources.filter((source) => source.toolCallIds?.includes(tool.toolCallId));
}

export function parseWebFetchOutcomes(outputPreview: string | undefined): WebFetchOutcomeItem[] {
  if (!outputPreview) return [];
  const trimmed = outputPreview.trimStart();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return [];
  const parsed = parseJsonPreviewText(outputPreview);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  if ('_unparsed' in parsed) return [];
  const items = (parsed as { items?: unknown }).items;
  if (!Array.isArray(items)) return [];
  return items.filter(
    (item): item is WebFetchOutcomeItem =>
      typeof item === 'object' &&
      item !== null &&
      typeof (item as { requestedUrl?: unknown }).requestedUrl === 'string' &&
      ((item as { status?: unknown }).status === 'succeeded' ||
        (item as { status?: unknown }).status === 'failed' ||
        (item as { status?: unknown }).status === 'skipped'),
  );
}

function sourceKey(source: SourceView): string {
  return source.normalizedUrl || source.url || source.id;
}

function sourceRank(source: SourceView): number {
  if (source.kind === 'fetched' && source.used) return 3;
  if (source.kind === 'fetched') return 2;
  return 1;
}

function mergeSources(sources: SourceView[]): SourceView[] {
  const byKey = new Map<string, SourceView>();
  for (const source of sources) {
    const key = sourceKey(source);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, source);
      continue;
    }
    const preferNew = sourceRank(source) > sourceRank(existing);
    const primary = preferNew ? source : existing;
    const secondary = preferNew ? existing : source;
    const mergedIds = Array.from(
      new Set([...(primary.toolCallIds ?? []), ...(secondary.toolCallIds ?? [])]),
    );
    byKey.set(key, {
      ...secondary,
      ...primary,
      used: Boolean(primary.used || secondary.used),
      passages: primary.passages?.length ? primary.passages : secondary.passages,
      toolCallIds: mergedIds.length ? mergedIds : undefined,
    });
  }
  return [...byKey.values()];
}

export function formatDurationMs(totalMs: number): string {
  if (!Number.isFinite(totalMs) || totalMs <= 0) return '';
  if (totalMs < 1000) return `${Math.round(totalMs)} 毫秒`;
  const totalSeconds = Math.round(totalMs / 1000);
  if (totalSeconds < 60) return `${totalSeconds} 秒`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分`;
}

export function formatToolSourceMeta(tool: ToolCallView, showTown = true): string {
  const [residentId] = assignment(tool);
  const residentName = residents[residentId]?.[showTown ? 0 : 1] ?? '统筹';
  const mcpMatch = /^mcp__(.+?)__(.+)$/.exec(tool.toolName);
  if (mcpMatch) {
    const server = mcpMatch[1]!.replace(/Mcp$/i, '');
    return `${residentName} · ${server}`;
  }
  if (tool.toolName === 'bash' || tool.toolName === 'execute_command') {
    return `${residentName} · 终端`;
  }
  if (tool.toolName === 'image_search') return `${residentName} · 配图检索`;
  if (tool.toolName === 'web_search') return `${residentName} · 网页检索`;
  if (tool.toolName === 'web_fetch') return `${residentName} · 网页阅读`;
  return residentName;
}

const FILE_OUTPUT_TOOLS = new Set(['create_file', 'create_report', 'ppt_export']);

export function formatToolHeadline(tool: ToolCallView): string {
  const base = tool.title || tool.toolName;
  const rawInput = tool.inputSummary?.trim();
  if (!rawInput) return base;
  const cleaned = rawInput
    .replace(/\bfields\s*=\s*\[[^\]]*\]\s*,?/gi, '')
    .replace(/\b(?:start_date|end_date|limit|offset|page|format)\s*=\s*[^,\s]+\s*,?/gi, '')
    .replace(/\b(?:query|q|ts_code|command|url|path|file_id|artifact_id)\s*=\s*/gi, '')
    .replace(/^[\s,·]+|[\s,·]+$/g, '')
    .replace(/\s+/g, ' ');
  if (!cleaned || base.includes(cleaned)) return base;
  const snippet = cleaned.length > 36 ? `${cleaned.slice(0, 36)}…` : cleaned;
  return `${base} · ${snippet}`;
}

export function formatToolRowMeta(tool: ToolCallView): {
  text: string;
  tone?: 'live' | 'fail';
} {
  if (active(tool)) return { text: '执行中…', tone: 'live' };
  if (tool.status === 'failed') return { text: '未成功', tone: 'fail' };
  if (tool.status === 'cancelled') return { text: '已取消' };
  if (tool.toolName === 'web_fetch' && tool.sourceCount !== undefined) {
    const outcomes = parseWebFetchOutcomes(tool.outputPreview);
    const skipped = outcomes.filter((item) => item.status === 'skipped').length;
    const failed = Math.max(0, (tool.resultCount ?? outcomes.length) - tool.sourceCount - skipped);
    const parts = [`成功 ${tool.sourceCount}`];
    if (failed) parts.push(`失败 ${failed}`);
    if (skipped) parts.push(`跳过 ${skipped}`);
    return { text: parts.join(' · '), ...(failed && !tool.sourceCount ? { tone: 'fail' } : {}) };
  }
  if (tool.resultCount !== undefined && (tool.toolName === 'read_file' || tool.toolName === 'read_file_lines'))
    return { text: `${tool.resultCount} 行` };
  if (tool.toolName === 'image_search')
    return { text: `${tool.imageResults?.length ?? tool.resultCount ?? 0} 张配图` };
  if (tool.resultCount !== undefined) return { text: `${tool.resultCount} 条结果` };
  if (tool.sourceCount !== undefined) return { text: `${tool.sourceCount} 条来源` };
  if (tool.elapsed) return { text: tool.elapsed };
  return { text: '已完成' };
}

export function pickFallbackTool(executions: ToolCallView[]): ToolCallView | undefined {
  for (let i = executions.length - 1; i >= 0; i -= 1) {
    const tool = executions[i]!;
    if (!HOUSEKEEPING_TOOLS.has(tool.toolName)) return tool;
  }
  return executions.at(-1);
}

export function projectWorkspaceDesk(state: WorkbenchState): WorkspaceDeskProjection {
  const runExecutions = state.executions.filter((tool) => tool.runId === state.runId);
  const status = state.activeInterrupt ? 'waiting_for_user' : state.activityStatus;
  const live = status === 'running' || status === 'final_answer' || status === 'resuming';
  const runFailed = status === 'failed';

  const byResident: ToolCallView[][] = residents.map(() => []);
  const activeTools: ToolCallView[] = [];
  const failedTools: ToolCallView[] = [];
  const searchQueriesSet = new Set<string>();
  const failedFetchMap = new Map<string, WebFetchOutcomeItem>();
  let totalDurationMs = 0;

  for (const tool of runExecutions) {
    const [residentId] = assignment(tool);
    byResident[residentId]!.push(tool);
    if (active(tool)) activeTools.push(tool);
    if (tool.status === 'failed') failedTools.push(tool);
    if (typeof tool.durationMs === 'number' && Number.isFinite(tool.durationMs)) {
      totalDurationMs += tool.durationMs;
    }
    if (tool.toolName === 'web_search' && tool.inputSummary.trim()) {
      searchQueriesSet.add(tool.inputSummary.trim());
    }
    if (tool.toolName === 'web_fetch') {
      for (const item of parseWebFetchOutcomes(tool.outputPreview)) {
        if (item.status !== 'succeeded' && !failedFetchMap.has(item.requestedUrl)) {
          failedFetchMap.set(item.requestedUrl, item);
        }
      }
    }
  }

  const allSources = mergeSources(state.sources);
  const fetchedSources = allSources.filter((s) => s.kind === 'fetched');
  const files = runOutputs(state);
  const planItems = state.plan?.plan;
  const plan: WorkspacePlanSummary | undefined = planItems?.length
    ? {
        status,
        items: planItems,
        completed: planItems.filter((item) => item.status === 'completed').length,
        total: planItems.length,
      }
    : undefined;

  const computeTools = byResident[2] ?? [];
  const mcpTools = byResident[6] ?? [];
  const leadTools = byResident[5] ?? [];
  const delivered = new Set(files.map((file) => file.artifactId));
  const deskTools = runExecutions.filter((tool) => {
    if (tool.status !== 'completed') return true;
    if (tool.toolName === 'update_plan') return !plan;
    return !(
      FILE_OUTPUT_TOOLS.has(tool.toolName) &&
      tool.artifactId &&
      delivered.has(tool.artifactId)
    );
  });
  const failedFetchItems = [...failedFetchMap.values()];
  const hasStructuredOutcomes = Boolean(
    files.length > 0 ||
    deskTools.length > 0 ||
    allSources.length > 0 ||
    failedFetchItems.length > 0 ||
    plan?.total,
  );

  return {
    runExecutions,
    live,
    runFailed,
    activeTools,
    failedTools,
    files,
    plan,
    searchQueries: [...searchQueriesSet],
    allSources,
    fetchedSources,
    failedFetchItems,
    computeTools,
    mcpTools,
    leadTools,
    deskTools,
    byResident,
    totalDurationMs,
    totalDurationLabel: formatDurationMs(totalDurationMs),
    hasStructuredOutcomes,
  };
}
