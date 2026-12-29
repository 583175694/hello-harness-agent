import { ProjectReplyTarget, sessionDrag } from './features/agent/model/project-interactions';
import { ProjectIcon } from './features/agent/components/project-appearance';
import {FolderInput} from 'lucide-react';
import { projects } from './api/projects';
import {
  ProjectNav, MoveDialog, DeletionNotice,
  ProjectHeading,
  ProjectAssets,
  ProjectCrumb,
} from './features/agent/components/project-workspace';
import type { ProjectView } from '@harness/agent-protocol';
import {
  mergeWorkbenchDeliverables,
  resolveWorkbenchOpenOnToolEvent,
  optimisticRevisionAttachments,
} from './workbench-updates';
import { WorkspaceCall, focusedCall } from './features/agent/model/workspace-focus';
import {
  changePanel,
  reconcilePanel,
  resumeLabel,
  startRun,
  visibleWorkbench,
  type PanelAction,
  type WebSession,
} from './features/agent/model/workbench-interaction';
import { savePanel, restorePanel, clearPanels } from './features/agent/model/workbench-storage';
import {
  Ellipsis,
  Menu,
  PanelLeft,
  PanelRight,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';

import { extractTrailingAutoSourceSection } from './features/agent/model/message-sources';
import { observeRunConnection, presentAssistantBlocks } from '@harness/agent-conversation';
import {
  applyRunEventToSession,
  applyRunSnapshotToSession,
  sortSessionSummaries,
  type RunReducerDeps,
  type SessionTimeGroup,
} from '@harness/agent-run-state';
import { buildPptPrompt, type PptStyleId } from './features/agent/config/ppt-themes';
import {
  ApiProblem,
  cancelRun,
  createClientId,
  cancelPendingInput,
  controlRun,
  createRun,
  createSession,
  deleteMessageFeedback,
  deleteSession,
  downloadSessionArtifactsBundle,
  getRun,
  getReadiness,
  getMe,
  getPublicAgentConfig,
  getSession,
  getRunDetail,
  listSessions,
  regenerateMessage,
  subscribeRun,
  updateSession,
  submitMessageFeedback,
  submitPendingInput,
  promotePendingInput,
  sendPendingInput,
  logout,
  uploadFile,
  getFile,
  retryFile,
  deleteFile,
  restoreArtifact,
} from './api/client';
import type { ToolStreamEvent } from './api/client';
import {
  AGENT_PROTOCOL_LIMITS,
  assistantContentBlockSchema,
  assistantAgentMetadataRestoreSchema,
  normalizeSourceUrl,
} from '@harness/agent-protocol';
import type {
  AssistantContentBlock,
  PersistedMessage,
  RunSnapshot,
  RunDetailResponse,
  RunStreamEvent,
  SessionSummary,
  SourceProvenance,
  ReasoningEffort,
  FileRef,
  PublicModelConfig,
  PendingUserInputView,
  ToolApprovalDecision,
  AssistantArtifactBlock,
  ArtifactRef,
  BashPublicToolResult,
  BashTerminalView,
  AuthUserView,
} from '@harness/agent-protocol';
import type {
  AgentUiState,
  ConversationItem,
  PreviewState,
  ServiceState,
  SourceView,
  ToolCallView,
  WorkbenchFocusTarget,
  WorkbenchState,
} from './features/agent/model/types';
import { cloneAssistantBlocks } from './features/agent/model/conversation-blocks';
import {
  bashTerminalFromInput,
  mergeBashTerminalView,
} from './features/agent/model/bash-transparent';
import { nextSourceNumber } from './features/agent/model/source-identifiers';
import {
  fetchProvenance,
  liveCompletedDetail,
  liveOutputSummary,
  liveToolCounts,
  persistedActivityStatus,
  persistedOutputSummary,
  persistedToolDetail,
  toolEventStatus,
  asToolCopyInput,
  resolveActivityToolName,
  streamToolInputSummary,
  streamToolTitle,
  toolRunningDetail,
} from './features/agent/model/tool-copy';
import { useWorkbenchSidebar } from './features/agent/hooks/use-session-sidebar-open';
import {
  requestTaskNotificationPermissionOnce,
  useDocumentTitleStatus,
} from './features/agent/hooks/use-document-title-status';
import {
  clearAllSessionDrafts,
  clearSessionDraft,
  draftScopeKey,
  moveSessionDraft,
  readSessionDraft,
  writeSessionDraft,
} from './features/agent/model/session-drafts';
import { AgentSplitLayout } from './features/agent/components/agent-split-layout';
import { WorkbenchShell } from './features/agent/components/workbench-views';
import { Conversation } from './features/agent/components/conversation';
import { SidebarUserMenu } from './features/agent/components/sidebar-user-menu';
import { SettingsDialog } from './features/agent/components/settings-dialog';
import { SearchDialog } from './features/agent/components/search-dialog';
import { LoginDialog } from './features/auth/login-dialog';
import { LOGOUT_CONFIRM, useConfirm } from './components/ui/confirm';
import { toast } from './components/ui/toast';
import { PREVIEW_STATES, makeFixture } from './features/agent/fixtures/preview';
import {
  AGENT_UI_COPY,
  APP_BRAND,
  SERVICE_STATE_LABELS,
} from './features/agent/config/ui.constants';
import { useDocumentTheme } from './theme';
import { PublicArtifactSharePage } from './features/agent/components/public-artifact-share-page';
import {
  Dialog,
  DialogAction,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './components/ui/dialog';

// 将传输和供应商异常转换为用户可读的提示文案。
function getErrorMessage(error: unknown): string {
  if (error instanceof ApiProblem) return error.problem.detail;
  if (error instanceof Error && error.name === 'ZodError')
    return '工具返回的数据格式异常，本次回答未完成，请稍后重试。';
  if (error instanceof Error) return error.message;
  return '请求暂时无法完成。';
}

// 仅在开发环境的预览路由中启用 fixture。
function getPreviewState(): PreviewState | null {
  const previewAllowed =
    import.meta.env.DEV || import.meta.env.MODE === 'test' || import.meta.env.VITEST === true;
  const route = new URL(window.location.href, window.location.origin || 'http://127.0.0.1');
  if (!previewAllowed || route.pathname !== '/agent/preview') return null;
  const value = route.searchParams.get('state') as PreviewState | null;
  return value && PREVIEW_STATES.some((item) => item.id === value) ? value : 'empty';
}

function getPublicShareToken(): string | null {
  if (typeof window === 'undefined') return null;
  const route = new URL(window.location.href, window.location.origin || 'http://127.0.0.1');
  const match = /^\/s\/([^/]+)\/?$/.exec(route.pathname);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

// 根据当前地址选择公开分享页、开发预览状态或生产状态。
export function App() {
  const publicShareToken = getPublicShareToken();
  if (publicShareToken) {
    return <PublicArtifactSharePage token={publicShareToken} />;
  }
  const preview = getPreviewState();
  return (
    <>
      {preview ? (
        <AppShell key={preview} previewState={makeFixture(preview)} />
      ) : (
        <PersistentAgentApp />
      )}
      {preview ? <PreviewSwitcher active={preview} /> : null}
    </>
  );
}

// 将工具耗时格式化为适合 Workbench 展示的短文本。
function formatToolDuration(durationMs: number): string {
  return durationMs < 1000 ? `${durationMs} 毫秒` : `${(durationMs / 1000).toFixed(1)} 秒`;
}

// detail 尚未 hydrate 时，用聊天 blocks 里的 tool_activity 恢复可点击的步骤列表。
function toolCallViewsFromActivityBlocks(
  blocks: AssistantContentBlock[],
  runId: string,
): ToolCallView[] {
  return blocks.flatMap((block) => {
    if (block.type !== 'tool_activity') return [];
    const displayToolName = resolveActivityToolName(block.toolName, undefined);
    const isRunning = block.status === 'running';
    return [
      {
        toolCallId: block.toolCallId,
        runId,
        stepId: block.toolCallId,
        toolName: displayToolName,
        ...(block.widgets?.length ? { widgets: block.widgets } : {}),
        ...(block.market ? { market: block.market } : {}),
        title: block.title,
        detail: persistedToolDetail(block.status, displayToolName),
        status: block.status,
        elapsed:
          block.durationMs !== undefined
            ? formatToolDuration(block.durationMs)
            : isRunning
              ? '进行中'
              : '',
        inputSummary: isRunning ? (block.summary ?? '') : (block.description ?? ''),
        ...(isRunning
          ? {}
          : { outputSummary: block.summary ?? persistedToolDetail(block.status, displayToolName) }),
        ...(block.toolName === 'bash' && block.terminalView
          ? { terminal: block.terminalView }
          : {}),
      },
    ];
  });
}

// 从任意网页地址读取适合 Workbench 展示的域名。
function sourceDomain(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

// 安全规范化来源 URL，损坏地址保留原值以避免实时投影中断。
function canonicalUrl(url: string): string {
  try {
    return normalizeSourceUrl(url);
  } catch {
    return url;
  }
}

// 返回来源可参与实时 canonical merge 的全部 URL。
function sourceViewUrls(source: SourceView): string[] {
  return [source.url, source.requestedUrl, source.normalizedUrl].filter((url): url is string =>
    Boolean(url),
  );
}

// 按固定优先级合并来源 provenance。
function preferredProvenance(
  left: SourceProvenance | undefined,
  right: SourceProvenance,
): SourceProvenance {
  const priority = { user_provided: 3, search_clue: 2, model_proposed: 1, unknown: 0 };
  return left && priority[left] >= priority[right] ? left : right;
}

type WorkbenchHeaderSource = { kind?: 'clue' | 'fetched'; used?: boolean };

type WorkbenchHeaderExecution = {
  toolName: string;
  status?: string;
  elapsed?: string;
};

function formatSourceEvidenceSubtitle(
  sources: ReadonlyArray<WorkbenchHeaderSource>,
): string | undefined {
  if (!sources.length) return undefined;
  const usedCount = sources.filter((source) => source.kind === 'fetched' && source.used).length;
  const fetchedCount = sources.filter((source) => source.kind === 'fetched').length;
  const clueCount = sources.filter((source) => source.kind === 'clue').length;
  if (fetchedCount) {
    return `${usedCount} 个回答采用 · ${fetchedCount} 个已读取 · ${clueCount} 个搜索线索`;
  }
  return `${clueCount} 个搜索线索`;
}

function workbenchExecutionPhase(
  executions: ReadonlyArray<WorkbenchHeaderExecution>,
): 'running' | 'completed' | 'idle' {
  if (!executions.length) return 'idle';
  if (
    executions.some(
      (item) =>
        item.status === 'running' ||
        item.status === 'pending' ||
        item.status === 'waiting' ||
        item.status === 'cancelling',
    )
  ) {
    return 'running';
  }
  if (executions.every((item) => item.status === 'completed')) return 'completed';
  return 'idle';
}

function workbenchElapsedHint(executions: ReadonlyArray<WorkbenchHeaderExecution>): string {
  const elapsed = executions.at(-1)?.elapsed;
  if (!elapsed || elapsed === '进行中') return '';
  return ` · 最近 ${elapsed}`;
}

function workbenchHeader(
  executions: ReadonlyArray<WorkbenchHeaderExecution>,
  sources: ReadonlyArray<WorkbenchHeaderSource>,
) {
  // 根据当前调用集合选择 Workbench 标题和摘要。
  const isFileTool = (toolName: string) =>
    toolName === 'search_file' || toolName === 'read_file' || toolName === 'read_file_lines';
  const isWebTool = (toolName: string) => toolName === 'web_search' || toolName === 'web_fetch';
  const phase = workbenchExecutionPhase(executions);
  const evidence = formatSourceEvidenceSubtitle(sources);
  const elapsedHint = workbenchElapsedHint(executions);
  const callCount = executions.length;

  if (callCount > 0 && executions.every((item) => isFileTool(item.toolName))) {
    const phaseCopy =
      phase === 'running'
        ? `正在读取 · ${callCount} 次文件调用${elapsedHint}`
        : phase === 'completed'
          ? `读取完成 · ${callCount} 次文件调用`
          : `${callCount} 次文件调用`;
    return { title: '文件读取', subtitle: phaseCopy };
  }
  if (callCount > 0 && executions.every((item) => isWebTool(item.toolName))) {
    const subtitle =
      phase === 'running'
        ? `正在执行 · ${callCount} 次调用${elapsedHint}`
        : phase === 'completed' && evidence
          ? `复核完成 · ${evidence}`
          : evidence
            ? `${callCount} 次调用 · ${evidence}`
            : `${callCount} 次调用 · ${sources.length} 个来源`;
    return {
      title: AGENT_UI_COPY.searchWorkbenchTitle,
      subtitle,
    };
  }
  const subtitle =
    phase === 'running'
      ? `正在执行 · ${callCount} 次调用${elapsedHint}`
      : phase === 'completed' && evidence
        ? `执行完成 · ${evidence}`
        : sources.length
          ? `${callCount} 次调用 · ${sources.length} 个来源`
          : `${callCount} 次调用`;
  return {
    title: '工具执行',
    subtitle,
  };
}

// 将持久化 assistant metadata 投影为可恢复的轻量 Workbench。
// eslint-disable-next-line react-refresh/only-export-components -- 导出纯投影函数供实时/恢复一致性单测复用。
export function workbenchFromPersistedMessage(
  message: PersistedMessage,
): WorkbenchState | undefined {
  // 从已持久化的 assistant metadata 恢复文件工具和来源投影。
  if (message.role !== 'assistant') return undefined;
  const metadata = assistantAgentMetadataRestoreSchema.safeParse(message.metadata);
  if (!metadata.success) return undefined;
  const executions = metadata.data.agent?.executions ?? [];
  const sources = metadata.data.agent?.sources ?? [];
  const delivery = message.deliveryStatus ?? metadata.data.deliveryStatus;
  const terminal = delivery === 'streaming' ? 'running' : delivery;
  const sourceSummaries = metadata.data.agent?.sourceSummaries ?? [];
  const summarySourceViews: SourceView[] = sourceSummaries.map((source) => ({
    id: source.id,
    title: source.title,
    domain: source.domain,
    url: source.url,
    excerpt: '',
    time: '',
    kind: source.kind,
    used: source.used,
  }));
  const contentBlocks = metadata.data.blocks ?? [];
  // Keep legacy citations addressable on their original turn, even without a run detail.
  const legacy = extractTrailingAutoSourceSection(
    presentAssistantBlocks(contentBlocks).finalText || message.content,
  ).extractedSources;
  const detailRef = metadata.data.agent?.detailRef;
  const toolCallCount = metadata.data.agent?.toolCallCount ?? 0;
  const hasToolActivity = contentBlocks.some((block) => block.type === 'tool_activity');
  const artifactBlocks = contentBlocks.filter(
    (block): block is AssistantArtifactBlock => block.type === 'artifact',
  );
  const markets = new Map<string, ToolCallView['market']>();
  const widgetsByCallId = new Map<string, ToolCallView['widgets']>();
  const bashTerminalByCallId = new Map<string, BashTerminalView>();
  for (const block of contentBlocks) {
    if (block.type === 'tool_activity' && block.widgets?.length) {
      widgetsByCallId.set(block.toolCallId, block.widgets);
    }
    if (block.type === 'tool_activity' && block.market) markets.set(block.toolCallId, block.market);
    if (block.type === 'tool_activity' && block.toolName === 'bash' && block.terminalView) {
      bashTerminalByCallId.set(block.toolCallId, block.terminalView);
    }
  }
  if (
    !executions.length &&
    !sources.length &&
    !sourceSummaries.length &&
    !legacy.length &&
    !hasToolActivity &&
    !metadata.data.plan &&
    !artifactBlocks.length
  )
    return undefined;
  function withLegacy(items: SourceView[]) {
    const urls = new Set(items.map((item) => item.url));
    return items.concat(legacy.filter((item) => !urls.has(item.url)).map((item) => ({
      ...item, excerpt: '', time: '',
    })));
  }
  const runIdForWorkbench = detailRef ?? message.runId;
  if (!executions.length && runIdForWorkbench && (hasToolActivity || toolCallCount > 0)) {
    const fallbackExecutions = toolCallViewsFromActivityBlocks(contentBlocks, runIdForWorkbench);
    return {
      runId: runIdForWorkbench,
      title: '工具执行',
      subtitle: fallbackExecutions.length
        ? `${fallbackExecutions.length} 次调用`
        : '正在加载工具详情…',
      activeView: 'tool_results',
      activityStatus: terminal ?? (fallbackExecutions.some((item) => item.status === 'running')
        ? 'running'
        : 'completed'),
      executions: fallbackExecutions,
      sources: withLegacy(summarySourceViews),
      followMode: 'auto',
      open: false,
      ...(metadata.data.plan ? { plan: metadata.data.plan } : {}),
      artifacts: artifactRefsFromAssistantBlocks(contentBlocks),
    };
  }
  const completedCount = executions.filter((execution) => execution.status === 'completed').length;
  const cancelledCount = executions.filter((execution) => execution.status === 'cancelled').length;
  let clueIndex = 0;
  let candidateIndex = 0;
  const sourceViews: SourceView[] = sources.length
    ? sources.map((source) => {
        if (source.kind === 'fetched') {
          candidateIndex += 1;
          return {
            id: `F${candidateIndex}`,
            title: source.title,
            domain: sourceDomain(source.finalUrl),
            url: source.finalUrl,
            excerpt: source.passages[0]?.text ?? '已读取网页，但没有匹配当前问题的原文片段。',
            time: new Date(source.retrievedAt).toLocaleString('zh-CN'),
            kind: 'fetched' as const,
            used: source.used,
            author: source.author,
            publishedAt: source.publishedAt,
            contentType: source.contentType,
            cacheStatus: source.cacheStatus,
            truncated: source.truncated,
            passages: source.passages,
            provenance: source.provenance,
            requestedUrl: source.requestedUrl,
            normalizedUrl: source.normalizedUrl,
            contentHash: source.contentHash,
            toolCallIds: source.toolCallIds,
          };
        }
        clueIndex += 1;
        return {
          id: `R${clueIndex}`,
          title: source.title,
          domain: source.domain,
          url: source.url,
          excerpt: source.snippet,
          time: new Date(source.retrievedAt).toLocaleString('zh-CN'),
          provider: source.provider,
          kind: 'clue' as const,
          used: source.used,
          provenance: source.provenance,
          toolCallIds: source.toolCallIds,
        };
      })
    : summarySourceViews;
  const header = workbenchHeader(executions, sourceViews);
  const artifacts = artifactRefsFromAssistantBlocks(artifactBlocks).map((a) => ({
    ...a,
    runId: a.runId ?? message.runId,
  }));
  return {
    runId: message.runId ?? message.id,
    title: header.title,
    subtitle: header.subtitle,
    activeView: 'tool_results',
    activityStatus: terminal ?? (executions.length
      ? persistedActivityStatus(completedCount, cancelledCount, executions.length)
      : 'completed'),
    executions: executions.map((execution) => {
      const input = asToolCopyInput(execution.input);
      let artifactId = execution.artifactId;
      // Older snapshots only recorded the requested filename.
      if (!artifactId && execution.status === 'completed' &&
          (execution.toolName === 'create_file' || execution.toolName === 'create_report' || execution.toolName === 'ppt_export')) {
        const matches = artifacts.filter((item) => item.fileName === execution.input.fileName);
        if (matches.length === 1) artifactId = matches[0]!.artifactId;
      }
      const publicName = execution.toolName === 'external_tool' ? execution.publicName : undefined;
      const displayToolName = resolveActivityToolName(execution.toolName, publicName);
      const terminal =
        execution.toolName === 'bash'
          ? mergeBashTerminalView(
              bashTerminalFromInput(input),
              bashTerminalByCallId.get(execution.toolCallId),
            )
          : undefined;
      return {
        toolCallId: execution.toolCallId,
        ...(widgetsByCallId.has(execution.toolCallId)
          ? { widgets: widgetsByCallId.get(execution.toolCallId) }
          : {}),
        ...(markets.has(execution.toolCallId) ? { market: markets.get(execution.toolCallId) } : {}),
        runId: message.runId ?? message.id,
        stepId: execution.toolCallId,
        toolName: displayToolName,
        ...(execution.toolName === 'external_tool' ? { isExternal: true } : {}),
        title: streamToolTitle({
          toolName: execution.toolName,
          input: execution.input,
          publicName,
        }),
        detail: persistedToolDetail(execution.status, displayToolName),
        status: execution.status,
        startedAt: execution.startedAt,
        durationMs: execution.durationMs,
        elapsed: formatToolDuration(execution.durationMs),
        inputSummary: streamToolInputSummary({
          toolName: execution.toolName,
          input: execution.input,
          publicName,
        }),
        ...(terminal ? { terminal } : {}),
        outputSummary: persistedOutputSummary({
          status: execution.status,
          toolName: execution.toolName,
          publicName,
          toolInput: execution.input,
          fileName: input.fileName,
          title: input.title,
          succeededCount: execution.succeededCount,
          failedCount: execution.failedCount,
          passageCount: execution.passageCount,
          resultCount: execution.resultCount,
          outputPreview: execution.outputPreview,
          errorDetail: execution.error?.detail,
        }),
        ...(execution.outputPreview !== undefined
          ? {
              outputPreview: execution.outputPreview,
              outputPreviewTruncated:
                Boolean(execution.outputRef) ||
                (execution.outputBytes !== undefined &&
                  execution.outputPreview.length < execution.outputBytes) ||
                (execution.outputCharCount !== undefined &&
                  execution.outputPreview.length < execution.outputCharCount),
              ...(execution.outputRef ? { outputRef: execution.outputRef } : {}),
              ...(execution.outputBytes !== undefined
                ? { outputBytes: execution.outputBytes }
                : {}),
            }
          : {}),
        resultCount: execution.resultCount,
        ...(execution.toolName === 'image_search' && execution.imageResults
          ? { imageResults: execution.imageResults }
          : {}),
        sourceCount:
          execution.toolName === 'web_fetch' ? execution.succeededCount : execution.resultCount,
        ...(execution.previewArtifactId ? { previewArtifactId: execution.previewArtifactId } : {}),
        ...(artifactId ? { artifactId } : {}),
      };
    }),
    followMode: 'auto',
    sources: withLegacy(sourceViews),
    ...(artifacts.length ? { artifacts } : {}),
    ...(metadata.data.plan ? { plan: metadata.data.plan } : {}),
    open: false,
  };
}

function artifactRefsFromAssistantBlocks(
  blocks: ReadonlyArray<AssistantContentBlock>,
): ArtifactRef[] {
  const seen = new Set<string>();
  const artifacts: ArtifactRef[] = [];
  for (const block of blocks) {
    if (block.type !== 'artifact') continue;
    if (seen.has(block.artifactId)) continue;
    seen.add(block.artifactId);
    const { id, type, roundId, roundSequence, blockSequence, ...artifact } = block;
    void id;
    void type;
    void roundId;
    void roundSequence;
    void blockSequence;
    artifacts.push(artifact);
  }
  return artifacts;
}

function isBashBackgroundToolResult(
  result: BashPublicToolResult,
): result is Extract<BashPublicToolResult, { kind: 'background' }> {
  return 'kind' in result && result.kind === 'background';
}

function collectedArtifactFromCommandResult(
  result: BashPublicToolResult,
): ArtifactRef | undefined {
  if (isBashBackgroundToolResult(result)) return undefined;
  return result.collection?.status === 'collected' ? result.collection.artifact : undefined;
}

function liveToolOutputPreview(
  event: Extract<ToolStreamEvent, { type: 'tool.completed' }>,
): { preview: string; truncated: boolean } | undefined {
  if (event.toolName === 'bash' || event.toolName === 'web_search' || event.toolName === 'image_search') {
    return undefined;
  }
  if (event.toolName === 'web_fetch') {
    const preview = JSON.stringify({
      items: event.result.results.map((item) =>
        item.status === 'succeeded'
          ? { requestedUrl: item.requestedUrl, status: item.status, title: item.title }
          : {
              requestedUrl: item.requestedUrl,
              status: item.status,
              code: item.code,
              detail: item.detail,
            },
      ),
    });
    return { preview, truncated: false };
  }
  if (
    event.toolName === 'external_tool' ||
    event.toolName === 'skills.list' ||
    event.toolName === 'skills.read' ||
    event.toolName === 'list_mcp_resources' ||
    event.toolName === 'list_mcp_resource_templates' ||
    event.toolName === 'read_mcp_resource' ||
    event.toolName === 'mcp_add_server'
  ) {
    return { preview: event.result.preview, truncated: Boolean(event.result.truncated) };
  }
  if (
    event.toolName === 'job_output' ||
    event.toolName === 'job_list' ||
    event.toolName === 'job_kill'
  ) {
    return { preview: event.result.text, truncated: false };
  }
  const text = JSON.stringify(event.result);
  if (!text) return undefined;
  const max = 131_072;
  return text.length <= max
    ? { preview: text, truncated: false }
    : { preview: text.slice(0, max), truncated: true };
}

// 将实时工具生命周期事件增量投影到当前 Workbench 状态。
// eslint-disable-next-line react-refresh/only-export-components -- 导出纯投影函数供实时/恢复一致性单测复用。
export function applyToolEvent(
  current: WorkbenchState | undefined,
  event: ToolStreamEvent,
  open: boolean,
  currentUserUrls: ReadonlySet<string> = new Set(),
): WorkbenchState {
  // 将实时工具事件归约为当前会话的 Workbench 状态。
  const base: WorkbenchState = current ?? {
    runId: event.messageId,
    title: AGENT_UI_COPY.searchWorkbenchTitle,
    subtitle: '正在搜索公开网页',
    activeView: 'tool_results',
    activityStatus: 'running',
    executions: [],
    followMode: 'auto',
    sources: [],
    open,
  };
  if (event.type === 'tool.started') {
    const bashTerminal =
      event.toolName === 'bash'
        ? mergeBashTerminalView(
            bashTerminalFromInput(event.input),
            'terminalView' in event ? event.terminalView : undefined,
          )
        : undefined;
    const publicName = 'publicName' in event ? event.publicName : undefined;
    const displayToolName = resolveActivityToolName(event.toolName, publicName);
    const tool: ToolCallView = {
      toolCallId: event.toolCallId,
      runId: event.messageId,
      stepId: event.toolCallId,
      startedAt: event.startedAt,
      toolName: displayToolName,
      ...(event.toolName === 'external_tool' ? { isExternal: true } : {}),
      title: streamToolTitle({
        toolName: event.toolName,
        input: event.input,
        publicName,
      }),
      detail: toolRunningDetail(displayToolName),
      status: 'running',
      elapsed: '进行中',
      inputSummary: streamToolInputSummary({
        toolName: event.toolName,
        input: event.input,
        publicName,
      }),
      ...(bashTerminal ? { terminal: bashTerminal } : {}),
    };
    const executions = base.executions.some((item) => item.toolCallId === event.toolCallId)
      ? base.executions
      : [...base.executions, tool];
    const header = workbenchHeader(executions, base.sources);
    return {
      ...base,
      open,
      title: header.title,
      subtitle: header.subtitle,
      activityStatus: 'running',
      executions,
      ...(base.followMode === 'auto'
        ? {
            focusTarget: {
              kind: 'tool_call' as const,
              runId: event.messageId,
              stepId: event.toolCallId,
              toolCallId: event.toolCallId,
            },
          }
        : {}),
    };
  }

  const completedEvent = event.type === 'tool.completed' ? event : undefined;
  const failedEvent = event.type === 'tool.failed' ? event : undefined;
  const cancelledEvent = event.type === 'tool.cancelled' ? event : undefined;
  const status = toolEventStatus(event.type);
  const completedFetch = completedEvent?.toolName === 'web_fetch' ? completedEvent : undefined;
  const completedApproval =
    completedEvent?.toolName === 'approval_test' ? completedEvent : undefined;
  const completedFileSearch =
    completedEvent?.toolName === 'search_file' ? completedEvent : undefined;
  const completedFileRead = completedEvent?.toolName === 'read_file' ? completedEvent : undefined;
  const completedFileReadLines =
    completedEvent?.toolName === 'read_file_lines' ? completedEvent : undefined;
  const completedCreateFile =
    completedEvent?.toolName === 'create_file' ? completedEvent : undefined;
  const completedCreateReport =
    completedEvent?.toolName === 'create_report' ? completedEvent : undefined;
  const completedPptExport =
    completedEvent?.toolName === 'ppt_export' ? completedEvent : undefined;
  const completedExecuteCommand =
    (completedEvent?.toolName === 'execute_command' || completedEvent?.toolName === 'bash') &&
    collectedArtifactFromCommandResult(completedEvent.result)
      ? completedEvent
      : undefined;
  const completedExternal =
    completedEvent?.toolName === 'external_tool' ? completedEvent : undefined;
  const completedLivePreview = completedEvent ? liveToolOutputPreview(completedEvent) : undefined;
  const completedArtifact =
    completedCreateFile ?? completedCreateReport ?? completedPptExport ?? completedExecuteCommand;
  const completedArtifactRefs: ArtifactRef[] | undefined = completedCreateFile
    ? [completedCreateFile.result.artifact]
    : completedCreateReport
      ? [completedCreateReport.result.artifact]
      : completedPptExport
        ? [
            completedPptExport.result.artifact,
            ...(completedPptExport.result.preview ? [completedPptExport.result.preview.artifact] : []),
          ]
        : completedExecuteCommand
          ? [collectedArtifactFromCommandResult(completedExecuteCommand.result)].filter(
              (artifact): artifact is ArtifactRef => Boolean(artifact),
            )
          : undefined;
  const completedArtifactRef = completedArtifactRefs?.[0];
  const fetchSucceeded =
    completedFetch?.result.results.filter((item) => item.status === 'succeeded') ?? [];
  const resultCount = liveToolCounts(
    completedEvent,
    completedFileSearch,
    completedFileReadLines,
    completedFileRead,
  );
  const sourceCount = completedFetch ? fetchSucceeded.length : resultCount;
  const executions = base.executions.map((tool) =>
    tool.toolCallId === event.toolCallId
      ? {
          ...tool,
          status,
          detail: completedEvent
            ? liveCompletedDetail(completedEvent.toolName)
            : (cancelledEvent?.detail ?? failedEvent?.detail ?? '工具执行失败'),
          durationMs: event.durationMs,
          elapsed: formatToolDuration(event.durationMs),
          ...(completedEvent?.toolName === 'bash'
            ? {
                terminal: mergeBashTerminalView(
                  tool.terminal,
                  'terminalView' in completedEvent ? completedEvent.terminalView : undefined,
                ),
              }
            : {}),
          outputSummary: completedEvent
            ? liveOutputSummary({
                toolName: completedEvent.toolName,
                publicName:
                  completedEvent.toolName === 'external_tool'
                    ? completedEvent.publicName
                    : undefined,
                toolInput:
                  completedEvent.toolName === 'external_tool' ? completedEvent.input : undefined,
                fetchStats: completedFetch?.result.stats,
                approvalEcho: completedApproval?.result.echoed,
                fileSearchCount: completedFileSearch?.result.matches.length,
                fileReadLineCount:
                  completedFileRead?.result.scope === 'file'
                    ? completedFileRead.result.lineCount
                    : (completedFileRead?.result.lines.length ??
                      completedFileReadLines?.result.lines.length),
                fileName: completedCreateFile?.result.file.fileName,
                reportTitle: completedCreateReport?.result.report.title,
                pptExport: completedPptExport
                  ? {
                      status: completedPptExport.result.status,
                      fileName: completedPptExport.result.file.fileName,
                    }
                  : undefined,
                searchResultCount:
                  completedEvent.toolName === 'web_search' || completedEvent.toolName === 'image_search'
                    ? completedEvent.result.results.length
                    : 0,
                toolSearch:
                  completedEvent.toolName === 'tool_search'
                    ? {
                        matchedTools: completedEvent.result.matchedTools,
                        activatedCount: completedEvent.result.activatedCount,
                      }
                    : undefined,
                memoryWrite:
                  completedEvent.toolName === 'memory_write' ? completedEvent.result : undefined,
                currentTime:
                  completedEvent.toolName === 'get_current_time' ? completedEvent.result : undefined,
                jobTool:
                  completedEvent.toolName === 'job_output' ||
                  completedEvent.toolName === 'job_list' ||
                  completedEvent.toolName === 'job_kill'
                    ? completedEvent.result
                    : undefined,
                builtinSummary:
                  'summary' in completedEvent.result &&
                  typeof completedEvent.result.summary === 'string'
                    ? completedEvent.result.summary
                    : undefined,
              })
            : (cancelledEvent?.detail ?? failedEvent?.detail),
          ...(completedExternal?.result.widgets?.length
            ? { widgets: completedExternal.result.widgets }
            : {}),
          ...(completedExternal?.result.market ? { market: completedExternal.result.market } : {}),
          ...(completedLivePreview
            ? {
                outputPreview: completedLivePreview.preview,
                outputPreviewTruncated: completedLivePreview.truncated,
              }
            : completedExternal
              ? {
                  outputPreview: completedExternal.result.preview,
                  outputPreviewTruncated: completedExternal.result.truncated,
                }
              : {}),
          ...(completedArtifactRef ? { artifactId: completedArtifactRef.artifactId } : {}),
          ...(completedPptExport?.result.preview
            ? { previewArtifactId: completedPptExport.result.preview.artifact.artifactId }
            : {}),
          ...(completedEvent?.toolName === 'image_search'
            ? { imageResults: completedEvent.result.results }
            : {}),
          resultCount,
          sourceCount,
        }
      : tool,
  );
  const sources = [...base.sources];
  if (event.type === 'tool.completed' && event.toolName === 'web_search') {
    let clueNumber = nextSourceNumber(base.sources, 'R');
    for (const source of event.result.results) {
      const sourceKey = canonicalUrl(source.url);
      const existing = sources.find((item) =>
        sourceViewUrls(item).some((url) => canonicalUrl(url) === sourceKey),
      );
      if (existing) {
        existing.toolCallIds = [...new Set([...(existing.toolCallIds ?? []), event.toolCallId])];
        if (existing.kind === 'clue')
          existing.provenance = preferredProvenance(existing.provenance, 'search_clue');
      } else {
        sources.push({
          id: `R${clueNumber}`,
          title: source.title,
          domain: source.domain,
          url: source.url,
          excerpt: source.snippet,
          time: new Date(event.completedAt).toLocaleString('zh-CN'),
          provider: event.result.provider,
          kind: 'clue',
          provenance: 'search_clue',
          toolCallIds: [event.toolCallId],
        });
        clueNumber += 1;
      }
    }
  }
  if (event.type === 'tool.completed' && event.toolName === 'web_fetch') {
    let candidateNumber = nextSourceNumber(base.sources, 'F');
    for (const source of event.result.results) {
      if (source.status !== 'succeeded' || !source.passages.length) continue;
      const resultUrls = new Set(
        [source.requestedUrl, source.finalUrl, source.normalizedUrl].map(canonicalUrl),
      );
      const urlIndexes = sources.flatMap((item, index) =>
        sourceViewUrls(item).some((url) => resultUrls.has(canonicalUrl(url))) ? [index] : [],
      );
      const hashIndexes = sources.flatMap((item, index) =>
        item.contentHash === source.contentHash ? [index] : [],
      );
      const collisions = [...new Set([...urlIndexes, ...hashIndexes])].sort((a, b) => a - b);
      const requestedKey = canonicalUrl(source.requestedUrl);
      const provenance = fetchProvenance(
        currentUserUrls.has(requestedKey),
        urlIndexes.some((index) => sources[index]?.kind === 'clue'),
      );
      // 仅 hash 相同但 URL 不同的来源保留首次卡片，只聚合执行身份。
      if (!urlIndexes.length && hashIndexes.length) {
        const target = sources[hashIndexes[0]!];
        if (target) {
          target.toolCallIds = [
            ...new Set([
              ...(target.toolCallIds ?? []),
              ...hashIndexes.flatMap((index) => sources[index]?.toolCallIds ?? []),
              event.toolCallId,
            ]),
          ];
          target.provenance = hashIndexes.reduce(
            (value, index) => preferredProvenance(value, sources[index]?.provenance ?? 'unknown'),
            preferredProvenance(target.provenance, provenance),
          );
        }
        for (const index of hashIndexes.slice(1).reverse()) sources.splice(index, 1);
        continue;
      }
      const existing = collisions[0] === undefined ? undefined : sources[collisions[0]];
      const candidateId = existing?.kind === 'fetched' ? existing.id : `F${candidateNumber++}`;
      const mergedToolCallIds = [
        ...new Set([
          ...(existing?.toolCallIds ?? []),
          ...collisions.flatMap((index) => sources[index]?.toolCallIds ?? []),
          event.toolCallId,
        ]),
      ];
      const mergedProvenance = collisions.reduce(
        (value, index) => preferredProvenance(value, sources[index]?.provenance ?? 'unknown'),
        provenance as SourceProvenance,
      );
      const candidate: SourceView = {
        id: candidateId,
        title: source.title,
        domain: sourceDomain(source.finalUrl),
        url: source.finalUrl,
        excerpt: source.passages[0]?.text ?? '',
        time: new Date(source.retrievedAt).toLocaleString('zh-CN'),
        kind: 'fetched',
        used: false,
        author: source.author,
        publishedAt: source.publishedAt,
        contentType: source.contentType,
        cacheStatus: source.cacheStatus,
        truncated: source.truncated,
        passages: source.passages,
        provenance: mergedProvenance,
        requestedUrl: source.requestedUrl,
        normalizedUrl: source.normalizedUrl,
        contentHash: source.contentHash,
        toolCallIds: mergedToolCallIds,
      };
      if (collisions[0] === undefined) sources.push(candidate);
      else {
        sources[collisions[0]] = candidate;
        for (const index of collisions.slice(1).reverse()) sources.splice(index, 1);
      }
    }
  }
  const header = workbenchHeader(executions, sources);
  const artifacts = (completedArtifactRefs ?? []).reduce<ArtifactRef[]>(
    (current, artifact) =>
      current.some((item) => item.artifactId === artifact.artifactId)
        ? current
        : [...current, artifact],
    base.artifacts ?? [],
  );
  return {
    ...base,
    open,
    title: header.title,
    activityStatus: cancelledEvent ? 'cancelled' : base.activityStatus,
    subtitle: header.subtitle,
    activeView: base.activeView,
    executions,
    sources,
    ...(completedArtifact && base.followMode === 'auto'
      ? {
          focusTarget: {
            kind: 'tool_call' as const,
            runId: base.runId,
            stepId: event.toolCallId,
            toolCallId: event.toolCallId,
          },
        }
      : {}),
    ...(artifacts?.length ? { artifacts } : {}),
  };
}

// 将持久化消息转换为 Conversation 可直接渲染的项目。
function toConversationItem(message: PersistedMessage): ConversationItem {
  // 将后端消息转换为会话区域使用的用户或 assistant 项目。
  if (message.role === 'user') {
    const metadataSkillNames = Array.isArray(message.metadata?.skillNames)
      ? message.metadata.skillNames.filter(
          (value): value is string => typeof value === 'string' && value.length > 0,
        )
      : undefined;
    return {
      id: message.id,
      kind: 'user',
      content: message.content,
      ...(metadataSkillNames?.length ? { skillNames: metadataSkillNames } : {}),
      ...(typeof message.metadata?.pendingInputId === 'string'
        ? { pendingInputId: message.metadata.pendingInputId }
        : {}),
      attachments: message.attachments,
      createdAt: message.createdAt,
    };
  }
  const metadata =
    typeof message.metadata === 'object' && message.metadata !== null
      ? (message.metadata as Record<string, unknown>)
      : {};
  const detailRef =
    typeof metadata.agent === 'object' &&
    metadata.agent !== null &&
    !Array.isArray(metadata.agent) &&
    typeof (metadata.agent as Record<string, unknown>).detailRef === 'string'
      ? ((metadata.agent as Record<string, unknown>).detailRef as string)
      : undefined;
  const blocksValue = metadata.blocks;
  const blocks = Array.isArray(blocksValue)
    ? blocksValue.flatMap((value): AssistantContentBlock[] => {
        // 兼容早期 Steer 持久化 bug：事件名被误写成内容块类型。
        const candidate =
          typeof value === 'object' && value !== null && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : value;
        const normalized =
          typeof candidate === 'object' &&
          candidate !== null &&
          !Array.isArray(candidate) &&
          candidate.type === 'user.intervention'
            ? { ...candidate, type: 'user_intervention' }
            : candidate;
        const parsed = assistantContentBlockSchema.safeParse(normalized);
        return parsed.success ? [parsed.data] : [];
      })
    : [];
  const restoredBlocks = blocks.length ? cloneAssistantBlocks(blocks) : [];
  const errorValue = metadata.error;
  const persistedError: { code: string; detail: string } | undefined =
    typeof errorValue === 'object' &&
    errorValue !== null &&
    !Array.isArray(errorValue) &&
    typeof (errorValue as Record<string, unknown>).code === 'string' &&
    typeof (errorValue as Record<string, unknown>).detail === 'string'
      ? {
          code: (errorValue as { code: string; detail: string }).code,
          detail: (errorValue as { code: string; detail: string }).detail,
        }
      : undefined;
  const finalBlocks = restoredBlocks.length
    ? restoredBlocks
    : [{ id: `${message.id}-text-1`, type: 'text' as const, content: message.content }];
  return {
    id: message.id,
    kind: 'assistant',
    ...((message.runId ?? detailRef) ? { runId: message.runId ?? detailRef } : {}),
    blocks: finalBlocks,
    ...(message.deliveryStatus ? { deliveryStatus: message.deliveryStatus } : {}),
    ...(persistedError ? { error: persistedError } : {}),
    ...(message.feedback ? { feedback: message.feedback } : {}),
    createdAt: message.createdAt,
    workbench: workbenchFromPersistedMessage(message),
  };
}

function messageWithRunDetail(
  message: PersistedMessage,
  detail: RunDetailResponse,
): PersistedMessage {
  const metadata =
    typeof message.metadata === 'object' && message.metadata !== null ? message.metadata : {};
  const existingAgent =
    typeof metadata.agent === 'object' && metadata.agent !== null && !Array.isArray(metadata.agent)
      ? metadata.agent
      : {};
  const existingToolCallCount =
    typeof (existingAgent as { toolCallCount?: unknown }).toolCallCount === 'number'
      ? (existingAgent as { toolCallCount: number }).toolCallCount
      : detail.executions.length;
  return {
    ...message,
    metadata: {
      ...metadata,
      ...(detail.context ? { context: detail.context } : {}),
      ...(detail.plan ? { plan: detail.plan } : {}),
      agent: {
        ...existingAgent,
        toolCallCount: existingToolCallCount,
        executions: detail.executions,
        sources: detail.sources,
        detailRef: detail.runId,
      },
    },
  };
}

function pendingStateForInput(
  input: PendingUserInputView | undefined,
): 'steer_pending' | 'steer_applied' | 'follow_up_pending' | undefined {
  if (!input) return undefined;
  if (input.kind === 'steer' && input.status === 'consumed') return 'steer_applied';
  if (input.kind === 'steer') return 'steer_pending';
  if (input.status === 'consumed') return 'follow_up_pending';
  return 'follow_up_pending';
}

function mergePendingSteerState(
  conversation: ConversationItem[],
  pendingInputs: PendingUserInputView[],
): ConversationItem[] {
  return conversation.map((item) => {
    if (item.kind !== 'user' || !item.pendingInputId) return item;
    const pending = pendingInputs.find((input) => input.id === item.pendingInputId);
    return { ...item, pendingState: pendingStateForInput(pending) };
  });
}

const EMPTY_PENDING_INPUTS: PendingUserInputView[] = [];

function uniquePendingInputs(items: PendingUserInputView[]): PendingUserInputView[] {
  // 合并重复的 Pending Input，并按服务端序号恢复稳定顺序。
  const merged = new Map<string, PendingUserInputView>();
  for (const item of items) {
    const previous = merged.get(item.id);
    // 延迟到达的全量列表不能把已提升的 Steer 回滚成 Follow-up。
    if (!previous || item.kind === 'steer' || previous.status !== 'pending')
      merged.set(item.id, item);
  }
  return [...merged.values()].sort((left, right) => left.sequence - right.sequence);
}

function preferRicherAssistant(
  current: ConversationItem | undefined,
  restored: ConversationItem,
): ConversationItem {
  if (
    current?.kind === 'assistant' &&
    restored.kind === 'assistant' &&
    current.blocks.length > restored.blocks.length
  ) {
    const blockArtifacts = artifactRefsFromAssistantBlocks(current.blocks);
    const workbenchSource = current.workbench ?? restored.workbench;
    const workbench = workbenchSource
      ? mergeWorkbenchDeliverables(
          {
            ...workbenchSource,
            ...(blockArtifacts.length ? { artifacts: blockArtifacts } : {}),
          },
          restored.workbench,
        )
      : undefined;
    return {
      ...restored,
      blocks: current.blocks,
      ...(workbench ? { workbench } : {}),
    };
  }
  return restored;
}

const runReducerDeps: RunReducerDeps = {
  toConversationItem,
  preferRicherAssistant,
  mergePendingSteerState,
  uniquePendingInputs,
  mergeWorkbenchDeliverables,
  applyToolEvent,
  // Desktop decides after projection, when the actual results and current panel intent are known.
  resolveWorkbenchOpenOnToolEvent: (previous, event, options) =>
    window.matchMedia?.('(max-width: 768px)').matches
      ? resolveWorkbenchOpenOnToolEvent(previous, event, options)
      : false,
  collectedArtifactFromCommandResult,
  canonicalUrl,
};

// 从首条用户输入构造创建会话时使用的临时标题。
function makeProvisionalTitle(content: string): string {
  return content.replace(/\s+/g, ' ').trim().slice(0, AGENT_PROTOCOL_LIMITS.sessionTitleMaxLength);
}

// 将当前会话选择同步到可刷新恢复的查询参数。
function updateSessionUrl(sessionId: string | null, replace = false): void {
  const url = sessionId ? `/agent?session=${encodeURIComponent(sessionId)}` : '/agent';
  window.history[replace ? 'replaceState' : 'pushState']({}, '', url);
}

export type { SessionTimeGroup };

function canAutoOpen(selected: boolean) {
  const width = document.querySelector('.main-shell')?.clientWidth || window.innerWidth;
  return selected && width >= 860;
}

function SessionSidebarToggleButton({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      className="icon-button toggle-session-sidebar shrink-0"
      type="button"
      aria-label={open ? '收起会话列表' : '展开会话列表'}
      title={open ? '收起会话列表' : '展开会话列表'}
      aria-expanded={open}
      onClick={onToggle}
    >
      <PanelLeft size={20} strokeWidth={2} aria-hidden="true">
        <rect x="3" y="3" width="6" height="18" rx="2" fill="currentColor" stroke="none" />
      </PanelLeft>
    </button>
  );
}

function WorkbenchOpenButton({
  disabled,
  title,
  onClick,
  hint,
}: {
  hint?: string;
  disabled: boolean;
  title: string;
  onClick: () => void;
}) {
  return (
    <button
      className="workbench-open-button ml-auto shrink-0"
      type="button"
      aria-label={AGENT_UI_COPY.openWorkbench}
      title={title}
      disabled={disabled}
      onClick={onClick}
    >
      <PanelRight size={20} strokeWidth={2} aria-hidden="true" />
      <span className="workbench-open-button__label">
        {hint ?? AGENT_UI_COPY.openWorkbenchLabel}
      </span>
    </button>
  );
}

// 管理生产页面的持久化会话、独立缓存和后台流。
function PersistentAgentApp() {
  const confirm = useConfirm();
  const [authUser, setAuthUser] = useState<AuthUserView | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  // 会话列表与 sessionStates 分离：前者驱动 Sidebar，后者缓存各会话独立 UI 投影。
  const [serviceState, setServiceState] = useState<ServiceState>('checking');
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [homeId, setHomeId] = useState<string | null>(null);
  const [homeMode, setHomeMode] = useState<'home' | 'chat'>('home');
  const [projectView, setProjectView] = useState<ProjectView>();
  const [revision, refreshProjects] = useState(0);
  const projectId = selectedSessionId
    ? sessions.find((s) => s.id === selectedSessionId)?.projectId
    : homeId;
  const project = projectView?.id === projectId ? projectView : undefined;
  const draftKey = homeId ? 'project:' + homeId : draftScopeKey(null);
  useEffect(() => {
    let live = true;
    if (projectId && authUser)
      projects
        .get(projectId)
        .then((p) => {
          if (live) setProjectView(p);
        })
        .catch(() => {
          if (live) setError('无法打开该项目。');
        });
    return () => {
      live = false;
    };
  }, [projectId, authUser]);
  function openProject(p: ProjectView) {
    startDraft();
    setHomeId(p.id);
    setHomeMode('home');
    setProjectView(p);
    refreshProjects((v) => v + 1);
    setPromptState(readSessionDraft('project:' + p.id));
    window.history.replaceState({}, '', '/agent?project=' + encodeURIComponent(p.id));
  }
  function startProjectChat(p: ProjectView) {
    startDraft();
    setHomeId(p.id);
    setHomeMode('chat');
    setProjectView(p);
    refreshProjects((v) => v + 1);
    setPromptState(readSessionDraft('project:' + p.id));
    updateSessionUrl(null, true);
  }
  function rememberProjectSession(session: SessionSummary) {
    const { id, title, projectId, status, isPinned, createdAt, updatedAt } = session;
    setSessions((current) => [
      { id, title, projectId, status, isPinned, createdAt, updatedAt },
      ...current.filter((s) => s.id !== session.id),
    ]);
  }
  const draftAttachments = useRef(new Map<string, FileRef[]>());
  function switchDraftAttachments(target: string | null) {
    const previous = selectedSessionIdRef.current;
    if (previous && previous === target) return;
    if (previous)
      draftAttachments.current.set(
        previous,
        attachments.filter((a) => !a.fileId.startsWith('pending-')),
      );
    Object.values(attachmentControllersRef.current).forEach((c) => c.abort());
    setAttachments(target ? (draftAttachments.current.get(target) ?? []) : []);
  }
  const authGeneration = useRef(0);
  const [panelOffsets] = useState(() => new Map<string, number>());
  const [sessionStates, setSessionStatesState] = useState<Record<string, WebSession>>({});
  const [sessionDetailLoadingIds, setSessionDetailLoadingIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  // pendingSessions 允许不同会话并行生成，同时限制同一会话重复提交。
  const [pendingSessions, setPendingSessions] = useState<Record<string, boolean>>({});
  const [draftPending, setDraftPending] = useState(false);
  const [draftState, setDraftState] = useState<AgentUiState>(() => makeFixture('empty'));
  const [prompt, setPromptState] = useState(() => readSessionDraft(draftScopeKey(null)));
  const setPromptForScope = useCallback(
    (next: string | ((current: string) => string), scope?: string) => {
      const targetScope = scope ?? (selectedSessionIdRef.current || draftKey);
      setPromptState((current) => {
        const resolved = typeof next === 'function' ? next(current) : next;
        writeSessionDraft(targetScope, resolved);
        return resolved;
      });
    },
    [draftKey],
  );
  // 当前待发送消息已上传或正在上传的附件。
  const [attachments, setAttachments] = useState<FileRef[]>([]);
  const [attachmentUploading, setAttachmentUploading] = useState(false);
  // 图片与非图片附件分别计数，供并发上传回调执行各自上限判断。
  const imageAttachmentCountRef = useRef(0);
  const fileAttachmentCountRef = useRef(0);
  // 每个上传任务的取消控制器。
  const attachmentControllersRef = useRef<Record<string, AbortController>>({});
  // 暂存失败或取消前的本地 File，供重新上传使用。
  const attachmentFilesRef = useRef<Record<string, File>>({});
  // 暂存失败附件的本地预览 URL，移除或重试成功时释放。
  const attachmentLocalUrlsRef = useRef<Record<string, string>>({});
  // 串行化多批次附件上传，避免并发创建会话或覆盖批量状态。
  const attachmentUploadQueueRef = useRef<Promise<void>>(Promise.resolve());
  const activeAttachmentUploadsRef = useRef(0);
  const [error, setError] = useState<string | null>(null);
  const [pendingInputsBySession, setPendingInputsBySessionState] = useState<
    Record<string, PendingUserInputView[]>
  >({});
  const [deleteTarget, setDeleteTarget] = useState<SessionSummary | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [searchDialogOpen, setSearchDialogOpen] = useState(false);
  const [searchDialogInitialQuery, setSearchDialogInitialQuery] = useState('');
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findTargetMessageId, setFindTargetMessageId] = useState<string | null>(null);
  const [loginOpen, setLoginOpen] = useState(false);
  const pendingSubmitTaskRef = useRef<string | null>(null);
  const skipClearPendingOnLoginCloseRef = useRef(false);
  const [reconnectRunId, setReconnectRunId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>('high');
  const [models, setModels] = useState<PublicModelConfig[]>([]);
  const [selectedModel, setSelectedModel] = useState('');
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [pptMode, setPptMode] = useState(false);
  const [pptStyleId, setPptStyleId] = useState<PptStyleId>('freestyle');
  const handleTogglePptMode = useCallback(() => {
    setPptMode((prev) => {
      if (prev) setPptStyleId('freestyle');
      return !prev;
    });
  }, []);
  // ref 为异步 SSE 回调提供最新值，避免闭包读取过期 React state。
  const selectedSessionIdRef = useRef<string | null>(null);
  const pendingSessionsRef = useRef<Record<string, boolean>>({});
  const sessionDetailRequestsRef = useRef<Set<string>>(new Set());
  const loadedSessionDetailsRef = useRef<Set<string>>(new Set());
  const runControllersRef = useRef<Record<string, AbortController>>({});
  const disposedRef = useRef(false);
  // 每个 Run 最后成功归约的 SSE cursor。
  const runSequencesRef = useRef<Record<string, number>>({});
  const sessionStatesRef = useRef<Record<string, WebSession>>({});
  const pendingInputsBySessionRef = useRef<Record<string, PendingUserInputView[]>>({});
  const sessionPaginationRef = useRef<Record<string, string | undefined>>({});
  const loadingOlderSessionRef = useRef<Set<string>>(new Set());
  const [sessionNextBefore, setSessionNextBefore] = useState<Record<string, string | undefined>>(
    {},
  );
  const [loadingOlderSessions, setLoadingOlderSessions] = useState<Set<string>>(new Set());
  // 草稿提交在创建持久化 Session 前可能跨越一次导航；递增 token 让旧请求失去“抢回”当前视图的资格。
  const draftSubmissionTokenRef = useRef(0);

  useEffect(() => {
    if (!authUser || !selectedModel || pendingSubmitTaskRef.current === null) return;
    const task = pendingSubmitTaskRef.current;
    pendingSubmitTaskRef.current = null;
    if (prompt.trim() !== task) return;
    void handleSubmit({ preventDefault: () => {} } as FormEvent<HTMLFormElement>);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 登录且模型就绪后续接一次发送
  }, [authUser, selectedModel]);

  useEffect(() => {
    pendingSessionsRef.current = pendingSessions;
  }, [pendingSessions]);

  useEffect(() => {
    // 待上传项还没有服务端 fileKind，先用 MIME 判断，避免并发回调读到旧计数。
    let images = 0;
    for (const attachment of attachments) {
      const isImage =
        attachment.fileKind === 'image' || attachment.mediaType.startsWith('image/');
      if (isImage) images += 1;
    }
    imageAttachmentCountRef.current = images;
    fileAttachmentCountRef.current = attachments.length - images;
  }, [attachments]);

  function applyPublicAgentConfig(config: Awaited<ReturnType<typeof getPublicAgentConfig>>): void {
    const selected =
      config.models.find((model) => model.id === config.defaultModel) ?? config.models[0];
    setModels(config.models);
    if (selected) {
      setSelectedModel(selected.id);
      setReasoningEffort(selected.reasoning.default);
    }
  }

  useEffect(() => {
    disposedRef.current = false;
    const controller = new AbortController();
    void getMe(controller.signal)
      .then(setAuthUser)
      .catch((error) => {
        if (error instanceof ApiProblem && error.problem.code === 'AUTH_REQUIRED') {
          setAuthUser(null);
          return;
        }
        setAuthUser(null);
      })
      .finally(() => setAuthChecking(false));
    void getPublicAgentConfig(controller.signal)
      .then(applyPublicAgentConfig)
      .catch(() => undefined);
    return () => {
      disposedRef.current = true;
      controller.abort();
      Object.values(runControllersRef.current).forEach((runController) => runController.abort());
      runControllersRef.current = {};
    };

  }, []);

  useEffect(() => {
    if (!authUser) return;
    const controller = new AbortController();
    void getPublicAgentConfig(controller.signal)
      .then(applyPublicAgentConfig)
      .catch(() => undefined);
    return () => controller.abort();

  }, [authUser]);

  function setSessionStates(
    update: (current: Record<string, WebSession>) => Record<string, WebSession>,
  ): void {
    const prev = sessionStatesRef.current;
    const next = update(prev);
    if (authUser && next !== prev) {
      for (const id of Object.keys(next)) {
        const state = next[id];
        if (state && state.panel !== prev[id]?.panel) savePanel(authUser.id, id, state);
      }
    }
    sessionStatesRef.current = next;
    setSessionStatesState(next);
  }

  // React state 决定渲染，Ref 为同一事件循环内的提交/SSE 回调提供即时值；必须同步写入，
  // 否则旧 render 的 Effect 可能在“新建后立即提交”时把请求错误路由到上一会话。
  function setSelectedSession(sessionId: string | null): void {
    setHomeId(null);
    setHomeMode('home');
    selectedSessionIdRef.current = sessionId;
    setSelectedSessionId(sessionId);
  }

  // 同步更新 pending ref 和 React 状态，避免异步详情请求读到旧值。
  function setSessionPending(sessionId: string, pending: boolean): void {
    const next = { ...pendingSessionsRef.current, [sessionId]: pending };
    pendingSessionsRef.current = next;
    setPendingSessions(next);
  }

  function setSessionPendingInputs(
    sessionId: string,
    update: PendingUserInputView[] | ((current: PendingUserInputView[]) => PendingUserInputView[]),
  ): void {
    const currentList = pendingInputsBySessionRef.current[sessionId] ?? EMPTY_PENDING_INPUTS;
    const nextList = typeof update === 'function' ? update(currentList) : update;
    if (nextList === currentList) return;
    const next = { ...pendingInputsBySessionRef.current, [sessionId]: nextList };
    pendingInputsBySessionRef.current = next;
    setPendingInputsBySessionState(next);
  }

  function clearSessionPendingInputs(sessionId: string): void {
    if (!(sessionId in pendingInputsBySessionRef.current)) return;
    const next = { ...pendingInputsBySessionRef.current };
    delete next[sessionId];
    pendingInputsBySessionRef.current = next;
    setPendingInputsBySessionState(next);
  }

  function clearAllPendingInputs(): void {
    pendingInputsBySessionRef.current = {};
    setPendingInputsBySessionState({});
  }

  function applyRunSnapshot(sessionId: string, snapshot: RunSnapshot): void {
    const target = sessionStatesRef.current[sessionId];
    if (
      !target ||
      (target.activeRunId && target.activeRunId !== snapshot.runId) ||
      (!target.activeRunId && target.workbench && target.workbench.runId !== snapshot.runId)
    )
      return;
    const cursor = runSequencesRef.current[snapshot.runId] ?? 0;
    const currentPending = pendingInputsBySessionRef.current[sessionId] ?? EMPTY_PENDING_INPUTS;
    const result = applyRunSnapshotToSession(
      sessionId,
      target,
      snapshot,
      currentPending,
      cursor,
      runReducerDeps,
    );
    if (result.skipped) return;
    const nextSession = reconcilePanel(
      target,
      result.sessionState,
      'snapshot',
      selectedSessionIdRef.current === sessionId,
    );
    runSequencesRef.current[snapshot.runId] = result.nextCursor;
    if (result.pendingInputs !== currentPending) {
      setSessionPendingInputs(sessionId, result.pendingInputs);
    }
    setSessionPending(sessionId, result.sessionPending);
    setSessionStates((current) =>
      current[sessionId] ? { ...current, [sessionId]: nextSession } : current,
    );
    if (result.errorDetail && selectedSessionIdRef.current === sessionId) {
      setError(result.errorDetail);
    }
  }

  function applyRunEvent(sessionId: string, event: RunStreamEvent, task = ''): void {
    const cursor = runSequencesRef.current[event.runId] ?? 0;
    if (event.type === 'run.snapshot') {
      applyRunSnapshot(sessionId, event.payload as RunSnapshot);
      return;
    }
    const target = sessionStatesRef.current[sessionId];
    if (!target) throw new Error('RUN_EVENT_TARGET_MISSING');
    if (!target.activeRunId && target.workbench && target.workbench.runId !== event.runId) return;
    const currentPending = pendingInputsBySessionRef.current[sessionId] ?? EMPTY_PENDING_INPUTS;
    const result = applyRunEventToSession(
      sessionId,
      target,
      currentPending,
      pendingSessionsRef.current[sessionId] ?? false,
      event,
      cursor,
      task,
      runReducerDeps,
    );
    if (result.duplicate) return;
    if (result.gap) throw new Error('RUN_EVENT_SEQUENCE_GAP');
    const update =
      event.type === 'plan.updated'
        ? 'plan'
        : event.type === 'tool.started' || event.type === 'tool.completed'
          ? 'tool'
          : event.type === 'run.completed'
            ? 'completed'
            : undefined;
    const nextSession = update
      ? reconcilePanel(
          target,
          result.sessionState,
          update,
          canAutoOpen(selectedSessionIdRef.current === sessionId),
        )
      : result.sessionState;
    runSequencesRef.current[event.runId] = result.nextCursor;
    if (result.pendingInputs !== currentPending) {
      setSessionPendingInputs(sessionId, result.pendingInputs);
    }
    setSessionPending(sessionId, result.sessionPending);
    setSessionStates((current) =>
      current[sessionId] ? { ...current, [sessionId]: nextSession } : current,
    );
    if (result.errorDetail && selectedSessionIdRef.current === sessionId) {
      setError(result.errorDetail);
    }
  }

  async function observeRun(
    sessionId: string,
    runId: string,
    task = '',
    skipInitialSnapshot = false,
  ): Promise<void> {
    // Observer 以 runId 独立存在，不绑定当前选中会话；切换视图不会中止后台生成。
    if (runControllersRef.current[runId]) return;
    const controller = new AbortController();
    runControllersRef.current[runId] = controller;
    setReconnectRunId((current) => (current === runId ? null : current));
    let terminalObserved = false;
    try {
      const outcome = await observeRunConnection(
        sessionId,
        runId,
        {
          getRun,
          subscribeRun,
          getCursor: (activeRunId) => runSequencesRef.current[activeRunId],
          applySnapshot: applyRunSnapshot,
          applyEvent: applyRunEvent,
          sleep: (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
        },
        { task, skipInitialSnapshot, signal: controller.signal },
      );
      terminalObserved = outcome.terminalObserved;
      if (terminalObserved) return;
    } catch (requestError) {
      if (!controller.signal.aborted) setError(getErrorMessage(requestError));
      if (!controller.signal.aborted) setReconnectRunId(runId);
    } finally {
      delete runControllersRef.current[runId];
      const active = sessionStatesRef.current[sessionId]?.activeRunId;
      if (
        !controller.signal.aborted &&
        sessionStatesRef.current[sessionId] &&
        (!active || active === runId)
      ) {
        try {
          // Terminal 后数据库是最终事实；非 Terminal 断流则用 Snapshot 补齐当前可见草稿。
          if (terminalObserved) {
            setReconnectRunId(null);
            // 终态后允许详情读取新的 active Run；Follow-up dispatcher 可能正在
            // 完成领取/创建事务，因此使用短暂重试保证下一轮及时进入 UI。
            setSessionPending(sessionId, false);
            await syncFollowUpAfterTerminal(sessionId);
          } else {
            const snapshot = await getRun(runId);
            applyRunSnapshot(sessionId, snapshot);
          }
          await refreshSessions();
        } catch {
          // Run 已持久化；最终刷新失败时保留当前投影。
        }
      }
    }
  }

  // 未登录时也检查 API 就绪，否则 Composer 会一直禁用，无法走「发送 → 登录」流程。
  useEffect(() => {
    if (authChecking || authUser) return;
    const controller = new AbortController();
    void getReadiness(controller.signal)
      .then(() => setServiceState('ready'))
      .catch((requestError) => {
        if (controller.signal.aborted) return;
        setServiceState('unavailable');
        setError(getErrorMessage(requestError));
      });
    return () => controller.abort();
  }, [authChecking, authUser]);

  const restoreSession = useEffectEvent((id: string) => loadSessionDetail(id));

  // 首次登录后检查服务、加载列表；仅在 URL 显式携带 ?session= 时恢复会话，否则默认停留首页。
  useEffect(() => {
    if (!authUser) return;
    const controller = new AbortController();
    void Promise.all([
      getReadiness(controller.signal),
      listSessions(controller.signal, 'unassigned'),
    ])
      .then(([, loadedSessions]) => {
        setServiceState('ready');
        setSessions(loadedSessions);
        const params = new URLSearchParams(window.location.search);
        const requestedId = params.get('session') ?? params.get('sessionId');
        const requestedProject = params.get('project');
        if (requestedProject && !requestedId && /^[a-zA-Z0-9_-]+$/.test(requestedProject)) {
          setSelectedSession(null);
          setHomeId(requestedProject);
          setPromptState(readSessionDraft('project:' + requestedProject));
          return;
        }
        const ownedTarget = requestedId
          ? loadedSessions.find((session) => session.id === requestedId)
          : undefined;
        if (ownedTarget) {
          setSelectedSession(ownedTarget.id);
          setPromptState(readSessionDraft(draftScopeKey(ownedTarget.id)));
          updateSessionUrl(ownedTarget.id, true);
          void restoreSession(ownedTarget.id);
        } else if (requestedId) {
          setSelectedSession(requestedId);
          setPromptState(readSessionDraft(draftScopeKey(requestedId)));
          updateSessionUrl(requestedId, true);
          void restoreSession(requestedId);
        } else {
          setSelectedSession(null);
          setPromptState(readSessionDraft(draftScopeKey(null)));
          updateSessionUrl(null, true);
        }
      })
      .catch((requestError) => {
        if (controller.signal.aborted) return;
        setServiceState('unavailable');
        setError(getErrorMessage(requestError));
      });
    return () => controller.abort();
  }, [authUser]);

  // 从 API 覆盖指定会话缓存，以数据库结果作为最终事实。
  // Active Run 期间禁止旧详情覆盖本地 Live Projection，改由独立 Run Observer 负责增量恢复。
  async function hydrateRunDetail(sessionId: string, runId: string): Promise<void> {
    if (sessionStatesRef.current[sessionId]?.activeRunId === runId) return;
    const detail = await getRunDetail(runId);
    setSessionStates((current) => {
      const state = current[sessionId];
      if (!state || state.activeRunId === runId) return current;
      let hydratedWorkbench: WorkbenchState | undefined;
      const conversation = state.conversation.map((item) => {
        if (item.kind !== 'assistant' || (item.runId ?? item.workbench?.runId) !== runId)
          return item;
        const message = {
          id: item.id,
          sessionId,
          role: 'assistant' as const,
          kind: 'assistant_delivery' as const,
          content: item.blocks
            .filter((block) => block.type === 'text')
            .map((block) => block.content)
            .join(''),
          runId,
          createdAt: item.createdAt ?? new Date().toISOString(),
          deliveryStatus: item.deliveryStatus,
          ...(item.error ? { error: item.error } : {}),
          metadata: {
            blocks: detail.blocks.length ? detail.blocks : item.blocks,
            ...(item.deliveryStatus ? { deliveryStatus: item.deliveryStatus } : {}),
            ...(item.error ? { error: item.error } : {}),
          },
        } satisfies PersistedMessage;
        const restored = toConversationItem(messageWithRunDetail(message, detail));
        if (restored.kind !== 'assistant') return item;
        const currentWorkbench = item.workbench;
        const restoredWorkbench = restored.workbench;
        const hydrated = {
          ...item,
          runId,
          workbench: restoredWorkbench
            ? mergeWorkbenchDeliverables(
                {
                  ...restoredWorkbench,
                  ...(currentWorkbench?.plan ? { plan: currentWorkbench.plan } : {}),
                  open: currentWorkbench?.open ?? restoredWorkbench.open,
                  activeView: currentWorkbench?.activeView ?? restoredWorkbench.activeView,
                  followMode: currentWorkbench?.followMode ?? restoredWorkbench.followMode,
                  ...(currentWorkbench?.focusTarget
                    ? { focusTarget: currentWorkbench.focusTarget }
                    : {}),
                },
                currentWorkbench,
              )
            : currentWorkbench,
        } satisfies ConversationItem;
        hydratedWorkbench = hydrated.workbench;
        return hydrated;
      });
      return {
        ...current,
        [sessionId]: {
          ...state,
          conversation,
          ...(state.workbench?.runId === runId && detail.context
            ? { context: detail.context }
            : {}),
          ...(hydratedWorkbench && state.workbench?.runId === runId
            ? {
                workbench: mergeWorkbenchDeliverables(
                  {
                    ...hydratedWorkbench,
                    open: state.workbench.open,
                    activeView: state.workbench.activeView,
                    followMode: state.workbench.followMode,
                    activityStatus: state.workbench.activityStatus,
                    focusTarget: state.workbench.focusTarget,
                  },
                  state.workbench,
                ),
              }
            : {}),
        },
      };
    });
  }

  async function loadSessionDetail(sessionId: string, force = false): Promise<void> {
    if (pendingSessionsRef.current[sessionId]) return;
    if (
      !force &&
      (loadedSessionDetailsRef.current.has(sessionId) ||
        sessionDetailRequestsRef.current.has(sessionId))
    )
      return;
    sessionDetailRequestsRef.current.add(sessionId);
    // Mark the session as loaded at request start so rapid navigation cannot
    // schedule a second detail request during the initial response window.
    if (!force) loadedSessionDetailsRef.current.add(sessionId);
    const trackLoadingPlaceholder = !sessionStatesRef.current[sessionId];
    if (trackLoadingPlaceholder) {
      setSessionDetailLoadingIds((current) => {
        if (current.has(sessionId)) return current;
        const next = new Set(current);
        next.add(sessionId);
        return next;
      });
    }
    try {
      const generation = authGeneration.current;
      const beforeRun = sessionStatesRef.current[sessionId]?.activeRunId;
      const pageSize = 100;
      const firstPage = await getSession(sessionId, undefined, { limit: pageSize });
      if (
        generation !== authGeneration.current ||
        beforeRun !== sessionStatesRef.current[sessionId]?.activeRunId
      )
        return;
      const session = firstPage.session;
      if (session.projectId) rememberProjectSession(session);
      sessionPaginationRef.current[sessionId] = session.pagination?.nextBefore;
      setSessionNextBefore((current) => ({
        ...current,
        [sessionId]: session.pagination?.nextBefore,
      }));
      if (pendingSessionsRef.current[sessionId]) return;
      setSessionPendingInputs(sessionId, uniquePendingInputs(session.pendingUserInputs));
      setSessionStates((current) => {
        const conversation = mergePendingSteerState(
          session.messages.map(toConversationItem),
          session.pendingUserInputs,
        );
        const existingPending =
          current[sessionId]?.conversation.filter(
            (item): item is Extract<ConversationItem, { kind: 'user' }> =>
              item.kind === 'user' && Boolean(item.pendingInputId),
          ) ?? [];
        const durableIds = new Set(
          conversation
            .filter(
              (item): item is Extract<ConversationItem, { kind: 'user' }> => item.kind === 'user',
            )
            .map((item) => item.pendingInputId)
            .filter((id): id is string => Boolean(id)),
        );
        const mergedConversation = [
          ...conversation,
          ...existingPending.filter(
            (item) => item.pendingInputId && !durableIds.has(item.pendingInputId),
          ),
        ].sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));
        const currentConversation = current[sessionId]?.conversation ?? [];
        const restoredConversation = mergedConversation.map((item) =>
          preferRicherAssistant(
            currentConversation.find((candidate) => candidate.id === item.id),
            item,
          ),
        );
        // Keep older, paginated messages while refreshing the newest page after a run.
        if (session.pagination?.nextBefore && conversation[0]?.createdAt) {
          const oldest = conversation[0].createdAt;
          const loadedIds = new Set(restoredConversation.map((item) => item.id));
          restoredConversation.unshift(
            ...currentConversation.filter(
              (item) => item.createdAt && item.createdAt < oldest && !loadedIds.has(item.id),
            ),
          );
        }
        const activeWorkbench = current[sessionId]?.workbench;
        const restoredItem = [...restoredConversation]
          .reverse()
          .find((item) => item.kind === 'assistant' && item.workbench);
        const restoredWorkbench =
          restoredItem?.kind === 'assistant' ? restoredItem.workbench : undefined;
        const sessionArtifacts = session.artifactSeries.flatMap((series) => series.versions);
        const latestAssistantRunId = [...session.messages]
          .reverse()
          .find((message) => message.role === 'assistant' && message.runId)?.runId;
        const workbenchBase =
          (restoredWorkbench?.runId === activeWorkbench?.runId && activeWorkbench?.executions.length
            ? activeWorkbench
            : restoredWorkbench) ??
          (sessionArtifacts.length
            ? {
                runId: latestAssistantRunId ?? session.id,
                title: '工具执行',
                subtitle: `${sessionArtifacts.length} 个文件`,
                activeView: 'tool_results' as const,
                activityStatus: 'completed' as const,
                executions: [],
                followMode: 'auto' as const,
                sources: [],
                open: false,
              }
            : undefined);
        const persistedContext = [...session.messages]
          .reverse()
          .map((msg) =>
            msg.role === 'assistant'
              ? assistantAgentMetadataRestoreSchema.safeParse(msg.metadata)
              : undefined,
          )
          .find((parsed) => parsed?.success && parsed.data.context)?.data?.context;
        const cachedContext = current[sessionId]?.context ?? persistedContext;
        let loaded: WebSession = {
          label: session.title,
          subtitle: '',
          conversation: restoredConversation,
          ...(session.activeRun
            ? { activeRunId: session.activeRun.runId }
            : { activeRunId: undefined }),
          ...(workbenchBase
            ? {
                workbench: mergeWorkbenchDeliverables(
                  {
                    ...workbenchBase,
                    open: false,
                  },
                  activeWorkbench,
                  { artifactSeries: session.artifactSeries },
                ),
              }
            : {}),
          ...(cachedContext ? { context: cachedContext } : {}),
          autoOpenSuppressedRunIds: current[sessionId]?.autoOpenSuppressedRunIds,
        };
        const previous = current[sessionId];
        if (session.activeRun && session.activeRun.runId !== loaded.workbench?.runId)
          loaded = startRun(loaded, session.activeRun.runId);
        if (previous) loaded = reconcilePanel(previous, loaded, 'restore', false);
        else if (authUser) loaded = restorePanel(authUser.id, sessionId, loaded);
        return { ...current, [sessionId]: loaded };
      });
      if (session.activeRun) {
        setSessionPending(sessionId, true);
        void observeRun(sessionId, session.activeRun.runId);
      }
      const latestAssistantRunId = [...session.messages]
        .reverse()
        .find((message) => message.role === 'assistant' && message.runId)?.runId;
      const viewed = sessionStatesRef.current[sessionId]?.panel?.viewingRunId;
      if (viewed && viewed !== latestAssistantRunId)
        void hydrateRunDetail(sessionId, viewed).catch(() => undefined);
      if (latestAssistantRunId) {
        void hydrateRunDetail(sessionId, latestAssistantRunId).catch(() => undefined);
      }
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      sessionDetailRequestsRef.current.delete(sessionId);
      if (trackLoadingPlaceholder) {
        setSessionDetailLoadingIds((current) => {
          if (!current.has(sessionId)) return current;
          const next = new Set(current);
          next.delete(sessionId);
          return next;
        });
      }
    }
  }

  async function loadOlderMessages(sessionId: string): Promise<void> {
    const before = sessionPaginationRef.current[sessionId];
    if (!before || loadingOlderSessionRef.current.has(sessionId)) return;
    loadingOlderSessionRef.current.add(sessionId);
    setLoadingOlderSessions((current) => new Set(current).add(sessionId));
    try {
      const { session } = await getSession(sessionId, undefined, { limit: 100, before });
      sessionPaginationRef.current[sessionId] = session.pagination?.nextBefore;
      setSessionNextBefore((current) => ({
        ...current,
        [sessionId]: session.pagination?.nextBefore,
      }));
      setSessionStates((current) => {
        const state = current[sessionId];
        if (!state) return current;
        const existingIds = new Set(state.conversation.map((item) => item.id));
        const older = session.messages
          .filter((message) => !existingIds.has(message.id))
          .map(toConversationItem);
        return {
          ...current,
          [sessionId]: {
            ...state,
            conversation: [...older, ...state.conversation].sort((a, b) =>
              (a.createdAt ?? '').localeCompare(b.createdAt ?? ''),
            ),
          },
        };
      });
    } finally {
      loadingOlderSessionRef.current.delete(sessionId);
      setLoadingOlderSessions((current) => {
        const next = new Set(current);
        next.delete(sessionId);
        return next;
      });
    }
  }

  // Terminal 与 Follow-up dispatcher 之间存在一个很短的事务切换窗口。
  // 终态 SSE 到达时，新 Run 可能尚未出现在 Session detail 中；短暂重试
  // 可以在不要求用户刷新页面的情况下，及时展示已领取的 Follow-up 用户消息
  // 并开始观察下一轮 Run。所有读取都是幂等的，发现 activeRun 后立即停止。
  async function syncFollowUpAfterTerminal(sessionId: string): Promise<void> {
    const delays = [0, 150, 350, 700, 1200];
    for (const delay of delays) {
      if (delay) await new Promise((resolve) => window.setTimeout(resolve, delay));
      if (disposedRef.current) return;
      if (pendingSessionsRef.current[sessionId]) continue;
      try {
        const { session } = await getSession(sessionId);
        if (session.activeRun) {
          // This session was already loaded before the terminal Run. Force a
          // detail refresh so the newly-created follow-up messages and Run are
          // merged into the live UI instead of being hidden by the cache guard.
          await loadSessionDetail(sessionId, true);
          return;
        }
        // 没有 active Run 时仍刷新一次，确保已消费的队列卡片被移除；
        // 后续重试负责覆盖 dispatcher 尚未完成的窗口。
        if (delay === delays[delays.length - 1]) await loadSessionDetail(sessionId, true);
      } catch {
        // 下一轮重试会重新读取 Durable 状态；终态本身已经可靠持久化。
      }
    }
  }

  // 重新读取侧栏顺序，同时保留各会话独立内容缓存。
  async function refreshSessions(): Promise<SessionSummary[]> {
    const loaded = await listSessions(undefined, 'unassigned');
    setSessions((current) => [...loaded, ...current.filter((s) => s.projectId)]);
    refreshProjects((n) => n + 1);
    return loaded;
  }

  // 切换会话只改变当前视图：先展示目标缓存，再异步刷新详情；不会 abort 任何 Run Observer。
  function selectSession(sessionId: string, options?: { preserveFind?: boolean }): void {
    switchDraftAttachments(sessionId);
    draftSubmissionTokenRef.current += 1;
    setDraftPending(false);
    setPptMode(false);
    setSelectedSession(sessionId);
    setPromptState(readSessionDraft(draftScopeKey(sessionId)));
    if (!options?.preserveFind) {
      setFindOpen(false);
      setFindQuery('');
      setFindTargetMessageId(null);
    }
    setError(null);
    updateSessionUrl(sessionId);
    setMobileNavOpen(false);
    if (
      !sessionStatesRef.current[sessionId] &&
      !sessionDetailRequestsRef.current.has(sessionId) &&
      !loadedSessionDetailsRef.current.has(sessionId)
    )
      void loadSessionDetail(sessionId);
  }

  // 新建按钮只进入本地空白草稿，不提前写数据库。
  function startDraft(): void {
    switchDraftAttachments(null);
    draftSubmissionTokenRef.current += 1;
    setDraftPending(false);
    setPptMode(false);
    setSelectedSession(null);
    setDraftState(makeFixture('empty'));
    setPromptState(readSessionDraft(draftScopeKey(null)));
    setFindOpen(false);
    setFindQuery('');
    setFindTargetMessageId(null);
    setError(null);
    updateSessionUrl(null);
    setMobileNavOpen(false);
  }

  async function loadOlderUntilMessage(sessionId: string, messageId: string): Promise<boolean> {
    const hasMessage = () =>
      Boolean(
        sessionStatesRef.current[sessionId]?.conversation.some((item) => item.id === messageId),
      );
    if (hasMessage()) return true;
    for (let page = 0; page < 10; page += 1) {
      if (!sessionPaginationRef.current[sessionId]) return hasMessage();
      await loadOlderMessages(sessionId);
      if (hasMessage()) return true;
    }
    return hasMessage();
  }

  async function handleJumpToMessage({
    sessionId,
    messageId,
    query,
  }: {
    sessionId: string;
    messageId: string;
    query: string;
  }): Promise<void> {
    setSearchDialogOpen(false);
    if (sessionId && selectedSessionIdRef.current !== sessionId) {
      selectSession(sessionId, { preserveFind: true });
      if (!sessionStatesRef.current[sessionId]) {
        await loadSessionDetail(sessionId);
      }
    }
    setFindQuery(query);
    setFindOpen(true);
    setFindTargetMessageId(messageId);
  }

  function dispatchPanel(action: PanelAction, id = selectedSessionIdRef.current) {
    if (!id) return;
    if (action.type === 'close' && document.activeElement?.closest('.agent-split-workbench-host')) {
      requestAnimationFrame(() =>
        document
          .querySelector<HTMLButtonElement>('.topbar .workbench-open-button')
          ?.focus({ preventScroll: true }),
      );
    }
    setSessionStates((current) => {
      const s = current[id];
      if (!s) return current;
      return { ...current, [id]: changePanel(s, action) };
    });
    if (action.type === 'focus' || action.type === 'open') {
      const s = sessionStatesRef.current[id];
      const runId = s?.panel?.viewingRunId ?? s?.workbench?.runId;
      if (runId) void hydrateRunDetail(id, runId).catch(() => undefined);
    }
  }

  function focusCurrentWorkbench(target: WorkbenchFocusTarget) {
    dispatchPanel({ type: 'focus', target });
  }
  function openCurrentWorkbenchPanel() {
    dispatchPanel({ type: 'open' });
  }

  // 删除确认后的会话，并按最新列表决定恢复落点。
  async function removeSession(sessionId: string): Promise<void> {
    try {
      await deleteSession(sessionId);
      if (authUser) clearPanels(authUser.id, sessionId);
      clearSessionDraft(draftScopeKey(sessionId));
      setSessionStates((current) => {
        const next = { ...current };
        delete next[sessionId];
        return next;
      });
      clearSessionPendingInputs(sessionId);
      setSessions((current) => current.filter((item) => item.id !== sessionId));
      const remaining = await refreshSessions();
      if (selectedSessionIdRef.current !== sessionId) return;
      const next = remaining[0];
      if (next) selectSession(next.id);
      else startDraft();
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    }
  }

  // 持久化会话局部更新，并同步侧栏与当前会话标题。
  async function modifySession(
    sessionId: string,
    input: { title?: string; isPinned?: boolean },
  ): Promise<void> {
    try {
      const updated = await updateSession(sessionId, input);
      setSessions((current) =>
        sortSessionSummaries(
          current.map((session) => (session.id === sessionId ? updated : session)),
        ),
      );
      if (input.title !== undefined) {
        setSessionStates((current) =>
          current[sessionId]
            ? { ...current, [sessionId]: { ...current[sessionId], label: updated.title } }
            : current,
        );
      }
      refreshProjects((n) => n + 1);
      setError(null);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
      throw requestError;
    }
  }

  // 提交消息；空白草稿先建会话，之后捕获稳定 targetId，异步流只更新该 Session。
  // 用户在生成期间切换到其他会话也不会让 Event 写入当前选中的错误目标。
  // 先显示本地临时缩略图，再上传图片并替换为服务端预览引用。
  // 上传附件并等待文本解析完成后再允许绑定消息。
  async function handleAttachment(
    file: File,
    options?: { clearErrorOnSuccess?: boolean },
  ): Promise<boolean> {
    // 上传前预占附件名额，避免多选文件并发回调使用旧状态。
    const fileIsImage = file.type.startsWith('image/');
    if (
      fileIsImage &&
      imageAttachmentCountRef.current >= AGENT_PROTOCOL_LIMITS.sessionImageAttachmentsMax
    ) {
      setError(`一条消息最多支持 ${AGENT_PROTOCOL_LIMITS.sessionImageAttachmentsMax} 张图片。`);
      return false;
    }
    if (
      !fileIsImage &&
      fileAttachmentCountRef.current >= AGENT_PROTOCOL_LIMITS.sessionFileAttachmentsMax
    ) {
      setError(`一条消息最多支持 ${AGENT_PROTOCOL_LIMITS.sessionFileAttachmentsMax} 个文件。`);
      return false;
    }
    if (fileIsImage) imageAttachmentCountRef.current += 1;
    else fileAttachmentCountRef.current += 1;
    // 选择图片后立即创建临时附件，让 UI 在上传请求期间也能显示 loading。
    // 在 API 请求完成前先反馈给用户；临时地址只用于 UI，并在服务端预览接管后释放。
    const localPreviewUrl = URL.createObjectURL(file);
    const pendingId = `pending-${createClientId()}`;
    attachmentFilesRef.current[pendingId] = file;
    attachmentLocalUrlsRef.current[pendingId] = localPreviewUrl;
    setAttachments((current) => [
      ...current,
      {
        fileId: pendingId,
        fileName: file.name,
        mediaType: file.type,
        size: file.size,
        width: 1,
        height: 1,
        status: 'processing',
        previewUrl: localPreviewUrl,
      },
    ]);
    const controller = new AbortController();
    attachmentControllersRef.current[pendingId] = controller;
    activeAttachmentUploadsRef.current += 1;
    setAttachmentUploading(true);
    try {
      let sessionId = selectedSessionIdRef.current;
      if (!sessionId) {
        const token = draftSubmissionTokenRef.current;
        const created = await (homeId
          ? projects.createSession(homeId, '文件任务')
          : createSession('文件任务'));
        if (token !== draftSubmissionTokenRef.current || controller.signal.aborted)
          throw new DOMException('已切换会话', 'AbortError');
        sessionId = created.id;
        setSessions((current) => [created, ...current]);
        // 先写入空会话缓存，避免 loadSessionDetail 期间出现整页 skeleton 导致输入框闪动。
        setSessionStates((current) => ({
          ...current,
          [created.id]: {
            label: created.title,
            subtitle: '',
            conversation: [],
          },
        }));
        moveSessionDraft(draftKey, draftScopeKey(sessionId));
        setSelectedSession(sessionId);
        updateSessionUrl(sessionId, true);
        await loadSessionDetail(sessionId);
      }
      const uploaded = await uploadFile(sessionId, file, controller.signal);
      // 服务端接收成功不代表解析完成，文本类文件需要继续查询状态。
      setAttachments((current) =>
        current.map((item) => (item.fileId === pendingId ? uploaded : item)),
      );
      delete attachmentFilesRef.current[pendingId];
      URL.revokeObjectURL(localPreviewUrl);
      delete attachmentLocalUrlsRef.current[pendingId];
      if (options?.clearErrorOnSuccess !== false) setError(null);
      if (uploaded.status === 'processing') {
        // 覆盖 API 的 30 秒解析超时，并留出一次状态写回和网络往返时间。
        for (let attempt = 0; attempt < 140; attempt += 1) {
          await new Promise((resolve) => window.setTimeout(resolve, 250));
          const current = await getFile(uploaded.fileId, controller.signal);
          setAttachments((items) =>
            items.map((item) => (item.fileId === uploaded.fileId ? current : item)),
          );
          if (current.status !== 'processing') break;
        }
      }
      return true;
    } catch (requestError) {
      if ((requestError as Error).name === 'AbortError') {
        URL.revokeObjectURL(localPreviewUrl);
        delete attachmentLocalUrlsRef.current[pendingId];
      } else {
        const errorCode =
          requestError instanceof ApiProblem ? requestError.problem.code : 'UPLOAD_FAILED';
        setAttachments((current) =>
          current.map((item) =>
            item.fileId === pendingId ? { ...item, status: 'failed', errorCode } : item,
          ),
        );
        setError(getErrorMessage(requestError));
      }
      return false;
    } finally {
      delete attachmentControllersRef.current[pendingId];
      activeAttachmentUploadsRef.current = Math.max(0, activeAttachmentUploadsRef.current - 1);
      setAttachmentUploading(activeAttachmentUploadsRef.current > 0);
    }
  }

  function enqueueAttachments(files: File[]): void {
    if (!files.length) return;
    activeAttachmentUploadsRef.current += 1;
    setAttachmentUploading(true);
    const batchToken = draftSubmissionTokenRef.current;
    attachmentUploadQueueRef.current = attachmentUploadQueueRef.current
      .then(async () => {
        let batchHadError = false;
        for (const file of files) {
          if (batchToken !== draftSubmissionTokenRef.current) break;
          const ok = await handleAttachment(file, { clearErrorOnSuccess: !batchHadError });
          if (!ok) batchHadError = true;
        }
      })
      .finally(() => {
        activeAttachmentUploadsRef.current = Math.max(0, activeAttachmentUploadsRef.current - 1);
        setAttachmentUploading(activeAttachmentUploadsRef.current > 0);
      });
  }

  // 从当前消息移除附件，并清理尚未发送的服务端文件。
  function removeAttachment(fileId: string): void {
    attachmentControllersRef.current[fileId]?.abort();
    delete attachmentFilesRef.current[fileId];
    const localUrl = attachmentLocalUrlsRef.current[fileId];
    if (localUrl) {
      URL.revokeObjectURL(localUrl);
      delete attachmentLocalUrlsRef.current[fileId];
    }
    const item = attachments.find((candidate) => candidate.fileId === fileId);
    if (item) {
      const wasImage =
        item.fileKind === 'image' || item.mediaType.startsWith('image/');
      if (wasImage) imageAttachmentCountRef.current = Math.max(0, imageAttachmentCountRef.current - 1);
      else fileAttachmentCountRef.current = Math.max(0, fileAttachmentCountRef.current - 1);
    }
    setAttachments((current) => current.filter((candidate) => candidate.fileId !== fileId));
    if (item && !fileId.startsWith('pending-')) void deleteFile(fileId).catch(() => undefined);
  }

  async function retryAttachment(fileId: string): Promise<void> {
    // 本地临时附件重新上传，已持久化附件调用服务端 retry 接口。
    const localFile = attachmentFilesRef.current[fileId];
    if (localFile) {
      delete attachmentFilesRef.current[fileId];
      const localUrl = attachmentLocalUrlsRef.current[fileId];
      if (localUrl) {
        URL.revokeObjectURL(localUrl);
        delete attachmentLocalUrlsRef.current[fileId];
      }
      if (localFile.type.startsWith('image/')) {
        imageAttachmentCountRef.current = Math.max(0, imageAttachmentCountRef.current - 1);
      } else {
        fileAttachmentCountRef.current = Math.max(0, fileAttachmentCountRef.current - 1);
      }
      setAttachments((current) => current.filter((item) => item.fileId !== fileId));
      enqueueAttachments([localFile]);
      return;
    }
    try {
      const retried = await retryFile(fileId);
      // 重试接口返回 processing，完成前持续刷新附件卡片状态。
      setAttachments((current) => current.map((item) => (item.fileId === fileId ? retried : item)));
      for (let attempt = 0; attempt < 140; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, 250));
        const refreshed = await getFile(fileId);
        setAttachments((current) =>
          current.map((item) => (item.fileId === fileId ? refreshed : item)),
        );
        if (refreshed.status !== 'processing') break;
      }
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    }
  }

  async function handleSubmit(
    event: FormEvent<HTMLFormElement>,
    promptOverride?: string,
  ): Promise<void> {
    event.preventDefault();
    const task = (promptOverride ?? prompt).trim();
    const currentId = selectedSessionIdRef.current;
    if (!task) return;
    if (authChecking) return;
    if (!authUser) {
      pendingSubmitTaskRef.current = task;
      setLoginOpen(true);
      return;
    }
    requestTaskNotificationPermissionOnce();
    // 运行中的消息进入 Pending User Input 收件箱，不创建第二个 Run。
    // 使用 ref 读取最新的运行态，避免 terminal/Follow-up 切换期间闭包里的
    // pendingSessions 旧值把消息误送到普通 Create Run（后端随后返回 active-run 冲突）。
    const runtimeActive = currentId
      ? Boolean(
          pendingSessionsRef.current[currentId] || sessionStatesRef.current[currentId]?.activeRunId,
        )
      : false;
    if (currentId && runtimeActive) {
      clearSessionDraft(currentId || draftKey);
      setPromptState('');
      setError(null);
      try {
        const result = (await submitPendingInput(currentId, task)) as {
          kind?: 'pending' | 'run';
          input?: PendingUserInputView;
        };
        if (result.input) {
          setSessionPendingInputs(currentId, (current) =>
            uniquePendingInputs([...current, result.input!]),
          );
          return;
        }
        if (result.kind !== 'run') return;
        setSessionPending(currentId, false);
        setSessionStates((current) =>
          current[currentId]
            ? { ...current, [currentId]: { ...current[currentId], activeRunId: undefined } }
            : current,
        );
      } catch (requestError) {
        setError(getErrorMessage(requestError));
        return;
      }
    } else if (currentId ? runtimeActive : draftPending) {
      return;
    }
    clearSessionDraft(currentId || draftKey);
    setPromptState('');
    setError(null);
    const submittedSkills =
      pptMode && !selectedSkills.includes('ai-ppt-html')
        ? [...selectedSkills, 'ai-ppt-html']
        : [...selectedSkills];
    const submittedTask = pptMode ? buildPptPrompt(task, pptStyleId) : task;
    const createdAt = new Date().toISOString();
    // 乐观 ID 在服务端返回真实 messageId 前稳定定位本轮消息。
    const localUserId = `local-user-${createClientId()}`;
    const localAssistantId = `local-assistant-${createClientId()}`;
    let assistantMessageId = localAssistantId;
    let createdRunId: string | undefined;
    let sessionId = currentId;
    const draftSubmissionToken = currentId ? undefined : ++draftSubmissionTokenRef.current;
    const optimisticAttachments = optimisticRevisionAttachments(
      attachments,
      uiState.revisionContext,
      uiState.workbench,
    );
    const optimisticUser: ConversationItem = {
      id: localUserId,
      kind: 'user',
      content: submittedTask,
      ...(submittedSkills.length ? { skillNames: submittedSkills } : {}),
      createdAt,
      ...(optimisticAttachments.length ? { attachments: optimisticAttachments } : {}),
    };
    const optimisticAssistant: ConversationItem = {
      id: localAssistantId,
      kind: 'assistant',
      createdAt,
      blocks: [],
      pending: true,
      deliveryStatus: 'streaming',
    };
    if (!sessionId) {
      setDraftPending(true);
      setDraftState({
        label: makeProvisionalTitle(task),
        subtitle: '',
        conversation: [optimisticUser, optimisticAssistant],
      });
    }

    try {
      if (!sessionId) {
        const created = await (homeId
          ? projects.createSession(homeId, makeProvisionalTitle(task))
          : createSession(makeProvisionalTitle(task)));
        sessionId = created.id;
        setSessions((current) => [created, ...current.filter((item) => item.id !== created.id)]);
        if (homeId) refreshProjects((n) => n + 1);
        // 用户可能已经切换到其他会话；旧草稿请求仍继续观察自己的 Run，
        // 但不得改变当前选中的会话或地址栏。
        if (draftSubmissionToken === draftSubmissionTokenRef.current) {
          setSelectedSession(created.id);
          updateSessionUrl(created.id, true);
        }
      }

      const targetId = sessionId;
      setSessionStates((current) => {
        const base = current[targetId] ?? {
          label: makeProvisionalTitle(task),
          subtitle: '',
          conversation: [],
        };
        return {
          ...current,
          [targetId]: {
            ...base,
            conversation: [...base.conversation, optimisticUser, optimisticAssistant],
          },
        };
      });
      setSessionPending(targetId, true);

      if (!selectedModel) throw new Error('模型配置尚未加载，请稍后重试。');
      const run = await createRun(
        targetId,
        submittedTask,
        selectedModel,
        reasoningEffort,
        attachments.map((item) => item.fileId),
        uiState.revisionContext
          ? { ...uiState.revisionContext, changeSummary: submittedTask.slice(0, 500) }
          : undefined,
        submittedSkills,
      );
      draftAttachments.current.delete(targetId);
      if (selectedSessionIdRef.current === targetId) setAttachments([]);
      setSelectedSkills([]);
      if (pptMode) {
        setPptMode(false);
        setPptStyleId('freestyle');
      }
      if (uiState.revisionContext)
        setSessionStates((current) => ({
          ...current,
          [targetId]: { ...current[targetId]!, revisionContext: undefined },
        }));
      assistantMessageId = run.assistantMessageId;
      createdRunId = run.runId;
      setSessionStates((current) => {
        const target = current[targetId];
        if (!target) return current;
        return {
          ...current,
          [targetId]: {
            ...startRun(target, run.runId),
            conversation: target.conversation.map((item) =>
              item.id === localUserId
                ? { ...item, id: run.userMessageId }
                : item.id === localAssistantId
                  ? { ...item, id: run.assistantMessageId, runId: run.runId }
                  : item,
            ),
          },
        };
      });
      await observeRun(targetId, run.runId, task, true);
      try {
        await refreshSessions();
      } catch {
        // 回答已经交付，侧栏刷新失败不回滚消息。
      }
    } catch (requestError) {
      if (sessionId) {
        const targetId = sessionId;
        setSessionStates((current) => {
          const target = current[targetId];
          if (!target) return current;
          return {
            ...current,
            [targetId]: {
              ...target,
              conversation: target.conversation.map((item) =>
                item.kind === 'assistant' && item.id === assistantMessageId
                  ? {
                      ...item,
                      pending: false,
                      deliveryStatus: 'failed',
                      error:
                        requestError instanceof ApiProblem
                          ? {
                              code: requestError.problem.code,
                              detail: requestError.problem.detail,
                            }
                          : {
                              code: 'REQUEST_FAILED',
                              detail: getErrorMessage(requestError),
                            },
                      blocks: item.blocks.length ? item.blocks : [],
                    }
                  : item,
              ),
            },
          };
        });
        void refreshSessions();
      } else {
        setPromptForScope(task, draftKey);
        setDraftState(makeFixture('empty'));
      }
      setError(getErrorMessage(requestError));
    } finally {
      if (sessionId) {
        const targetId = sessionId;
        const currentActiveRunId = sessionStatesRef.current[targetId]?.activeRunId;
        if (!currentActiveRunId || currentActiveRunId === createdRunId) {
          setSessionPending(targetId, false);
        }
      }
      if (
        draftSubmissionToken === undefined ||
        draftSubmissionToken === draftSubmissionTokenRef.current
      )
        setDraftPending(false);
    }
  }

  async function handleRegenerate(
    targetAssistantMessageId: string,
    promptText: string,
  ): Promise<void> {
    const sessionId = selectedSessionIdRef.current;
    if (!sessionId) return;
    if (authChecking || !authUser) {
      setLoginOpen(true);
      return;
    }
    if (pendingSessionsRef.current[sessionId] || sessionStatesRef.current[sessionId]?.activeRunId) {
      return;
    }
    if (!selectedModel) {
      setError('模型配置尚未加载，请稍后重试。');
      return;
    }

    const localAssistantId = `assistant-regen-${Date.now()}`;
    let activeAssistantId = localAssistantId;
    const prevState = sessionStatesRef.current[sessionId];
    const prevConversation = prevState?.conversation ?? [];
    const targetIndex = prevConversation.findIndex(
      (item) => item.kind === 'assistant' && item.id === targetAssistantMessageId,
    );
    if (targetIndex < 0) return;
    const previousAssistantItem = prevConversation[targetIndex]!;

    const prevUser = [...prevConversation.slice(0, targetIndex)]
      .reverse()
      .find((item) => item.kind === 'user');
    const prevUserId = prevUser?.id;

    setError(null);
    setSessionStates((current) => {
      const target = current[sessionId];
      if (!target) return current;
      return {
        ...current,
        [sessionId]: {
          ...target,
          conversation: target.conversation.map((item) =>
            item.kind === 'assistant' && item.id === targetAssistantMessageId
              ? {
                  id: localAssistantId,
                  kind: 'assistant' as const,
                  blocks: [],
                  pending: true,
                  createdAt: new Date().toISOString(),
                }
              : item,
          ),
        },
      };
    });
    setSessionPending(sessionId, true);

    try {
      const run = await regenerateMessage(
        sessionId,
        targetAssistantMessageId,
        selectedModel,
        reasoningEffort,
      );
      activeAssistantId = run.assistantMessageId;
      setSessionStates((current) => {
        const target = current[sessionId];
        if (!target) return current;
        return {
          ...current,
          [sessionId]: {
            ...startRun(target, run.runId),
            conversation: target.conversation.map((item) =>
              prevUserId && item.id === prevUserId
                ? { ...item, id: run.userMessageId }
                : item.id === localAssistantId
                  ? { ...item, id: run.assistantMessageId, runId: run.runId }
                  : item,
            ),
          },
        };
      });
      await observeRun(sessionId, run.runId, promptText, true);
      try {
        await refreshSessions();
      } catch {
        // 回答已经交付，侧栏刷新失败不回滚消息。
      }
    } catch (requestError) {
      setSessionStates((current) => {
        const target = current[sessionId];
        if (!target) return current;
        return {
          ...current,
          [sessionId]: {
            ...target,
            conversation: target.conversation.map((item) => {
              if (item.kind !== 'assistant' || item.id !== activeAssistantId) return item;
              if (activeAssistantId === localAssistantId) {
                return previousAssistantItem;
              }
              return {
                ...item,
                pending: false,
                deliveryStatus: 'failed',
                error:
                  requestError instanceof ApiProblem
                    ? {
                        code: requestError.problem.code,
                        detail: requestError.problem.detail,
                      }
                    : {
                        code: 'REQUEST_FAILED',
                        detail: getErrorMessage(requestError),
                      },
              };
            }),
          },
        };
      });
      setSessionPending(sessionId, false);
      setError(getErrorMessage(requestError));
    }
  }

  async function handleCancel(): Promise<void> {
    const sessionId = selectedSessionIdRef.current;
    const runId = sessionId ? sessionStates[sessionId]?.activeRunId : undefined;
    if (!sessionId || !runId) return;
    try {
      await cancelRun(runId);
      setSessionStates((current) =>
        current[sessionId]
          ? {
              ...current,
              [sessionId]: {
                ...current[sessionId],
                workbench: current[sessionId].workbench
                  ? { ...current[sessionId].workbench, activityStatus: 'cancelling' }
                  : undefined,
              },
            }
          : current,
      );
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    }
  }

  function beginArtifactRevision(artifact: ArtifactRef): void {
    if (!selectedSessionId || !artifact.seriesId || !artifact.versionNumber) return;
    const seriesId = artifact.seriesId;
    const expectedCurrentArtifactId = sessionStates[
      selectedSessionId
    ]?.workbench?.artifactSeries?.find((series) => series.seriesId === seriesId)?.currentArtifactId;
    if (!expectedCurrentArtifactId) return;
    setSessionStates((current) => ({
      ...current,
      [selectedSessionId]: {
        ...current[selectedSessionId]!,
        revisionContext: {
          seriesId,
          baseArtifactId: artifact.artifactId,
          expectedCurrentArtifactId,
        },
      },
    }));
    setPromptForScope(
      (current) =>
        current ||
        `请基于 ${artifact.logicalName ?? artifact.fileName} v${artifact.versionNumber} 修改：`,
    );
  }

  async function restoreArtifactVersion(artifact: ArtifactRef): Promise<void> {
    if (!selectedSessionId || !artifact.seriesId) return;
    const expectedCurrentArtifactId = sessionStates[
      selectedSessionId
    ]?.workbench?.artifactSeries?.find(
      (series) => series.seriesId === artifact.seriesId,
    )?.currentArtifactId;
    if (!expectedCurrentArtifactId) return;
    setError(null);
    try {
      await restoreArtifact(artifact.artifactId, expectedCurrentArtifactId);
      await loadSessionDetail(selectedSessionId, true);
      await refreshSessions();
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    }
  }

  async function handleClarificationResponse(interruptId: string, answer: string): Promise<void> {
    const sessionId = selectedSessionIdRef.current;
    const runId = sessionId ? sessionStatesRef.current[sessionId]?.activeRunId : undefined;
    if (!sessionId || !runId) return;
    try {
      const result = await controlRun(runId, {
        type: 'respond',
        interruptId,
        payload: { answer },
      });
      applyRunSnapshot(sessionId, result.snapshot);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
      try {
        applyRunSnapshot(sessionId, await getRun(runId));
      } catch {
        // 保留原始命令错误。
      }
    }
  }

  async function handleApprovalResponse(
    interruptId: string,
    decisions: ToolApprovalDecision[],
  ): Promise<void> {
    const sessionId = selectedSessionIdRef.current;
    const runId = sessionId ? sessionStatesRef.current[sessionId]?.activeRunId : undefined;
    if (!sessionId || !runId) return;
    try {
      const result = await controlRun(runId, {
        type: decisions.every((decision) => decision.decision === 'reject') ? 'reject' : 'approve',
        interruptId,
        decisions,
      });
      applyRunSnapshot(sessionId, result.snapshot);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
      try {
        applyRunSnapshot(sessionId, await getRun(runId));
      } catch {
        // 保留原始命令错误。
      }
    }
  }

  // 以下派生状态统一决定当前 Conversation、Composer 和 Workbench 布局。
  const isSharedSessionView = Boolean(
    selectedSessionId && !sessions.some((session) => session.id === selectedSessionId),
  );
  const uiState: WebSession = selectedSessionId
    ? (sessionStates[selectedSessionId] ?? {
        label: sessions.find((session) => session.id === selectedSessionId)?.title ?? '加载中…',
        subtitle: '',
        conversation: [],
      })
    : draftState;
  const sessionContentLoading = Boolean(
    selectedSessionId &&
    !sessionStates[selectedSessionId] &&
    sessionDetailLoadingIds.has(selectedSessionId),
  );
  // activeRunId 作为 Durable/Snapshot 侧的第二个信号，覆盖 Follow-up 新 Run
  // 刚创建但 pendingSessions React 状态尚未完成刷新的短窗口。
  const submitting = selectedSessionId
    ? Boolean(pendingSessions[selectedSessionId] || sessionStates[selectedSessionId]?.activeRunId)
    : draftPending;
  const pendingInputs = selectedSessionId
    ? (pendingInputsBySession[selectedSessionId] ?? EMPTY_PENDING_INPUTS)
    : EMPTY_PENDING_INPUTS;
  const panelState = visibleWorkbench(uiState);
  const workbenchPresent = Boolean(panelState);
  const workbenchOpen = Boolean(panelState?.open && workbenchPresent);
  const { sessionSidebarOpen, toggleSessionSidebar } = useWorkbenchSidebar(workbenchOpen);
  const hasRunningTask =
    draftPending ||
    Object.values(pendingSessions).some(Boolean) ||
    Boolean(uiState.activeRunId);
  const hasWaitingForUser =
    Boolean(uiState.activeInterrupt ?? uiState.workbench?.activeInterrupt) ||
    uiState.workbench?.activityStatus === 'waiting_for_user' ||
    Object.values(sessionStates).some(
      (sessionState) =>
        Boolean(sessionState.activeInterrupt ?? sessionState.workbench?.activeInterrupt) ||
        sessionState.workbench?.activityStatus === 'waiting_for_user',
    );
  useDocumentTitleStatus({
    hasRunning: hasRunningTask,
    hasWaitingForUser,
    baseTitle: APP_BRAND.name,
  });

  const sessionStatuses = useMemo(() => {
    const map: Record<string, 'running' | 'waiting_for_user' | 'paused' | 'failed'> = {};
    for (const session of sessions) {
      const sState = sessionStates[session.id];
      const wb = sState?.workbench;
      if (
        Boolean(sState?.activeInterrupt ?? wb?.activeInterrupt) ||
        wb?.activityStatus === 'waiting_for_user'
      ) {
        map[session.id] = 'waiting_for_user';
      } else if (wb?.activityStatus === 'paused' || wb?.activityStatus === 'pause_requested') {
        map[session.id] = 'paused';
      } else if (pendingSessions[session.id] || sState?.activeRunId) {
        map[session.id] = 'running';
      } else {
        const lastAssistant = sState?.conversation
          ? [...sState.conversation].reverse().find((item) => item.kind === 'assistant')
          : undefined;
        if (lastAssistant?.kind === 'assistant' && lastAssistant.deliveryStatus === 'failed') {
          map[session.id] = 'failed';
        }
      }
    }
    return map;
  }, [pendingSessions, sessionStates, sessions]);

  const handleGlobalShortcuts = useEffectEvent((event: KeyboardEvent) => {
    if (settingsOpen || loginOpen || searchDialogOpen || deleteTarget !== null) return;
    const mod = event.metaKey || event.ctrlKey;
    if (!mod || event.altKey) return;
    const key = event.key.toLowerCase();

    if (key === 'k' && !event.shiftKey) {
      if (!authUser) return;
      event.preventDefault();
      setSearchDialogInitialQuery('');
      setSearchDialogOpen(true);
      return;
    }
    if (key === 'o' && event.shiftKey) {
      event.preventDefault();
      startDraft();
      return;
    }
    if (event.key === '.' && !event.shiftKey) {
      const currentId = selectedSessionIdRef.current;
      if (!currentId) return;
      const current = sessionStatesRef.current[currentId];
      if (!current || !visibleWorkbench(current)) return;
      event.preventDefault();
      dispatchPanel({ type: visibleWorkbench(current)?.open ? 'close' : 'open' }, currentId);
      return;
    }
    if (key === 'f' && !event.shiftKey) {
      const currentConversation = selectedSessionIdRef.current
        ? sessionStatesRef.current[selectedSessionIdRef.current]?.conversation
        : undefined;
      if (!currentConversation?.length) return;
      // 第一次按 Ctrl/⌘+F 唤起页内查找条；已打开时再次按下则放行浏览器原生查找。
      if (findOpen) return;
      event.preventDefault();
      setFindOpen(true);
    }
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => handleGlobalShortcuts(event);
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  function resetSessionCache() {
    setProjectView(undefined);
    draftAttachments.current.clear();
    setAttachments([]);
    authGeneration.current += 1;
    Object.values(runControllersRef.current).forEach((controller) => controller.abort());
    runControllersRef.current = {};
    runSequencesRef.current = {};
    pendingSessionsRef.current = {};
    setPendingSessions({});
    if (authUser) clearPanels(authUser.id);
    panelOffsets.clear();
    sessionStatesRef.current = {};
    loadedSessionDetailsRef.current.clear();
    setSessionStatesState({});
  }

  async function handleLogout(): Promise<void> {
    if (!(await confirm(LOGOUT_CONFIRM))) return;
    try {
      await logout();
    } catch {
      // 仍清除本地态
    }
    clearAllSessionDrafts();
    setPromptState('');
    setAuthUser(null);
    setSessions([]);
    setSelectedSession(null);
    resetSessionCache();
    clearAllPendingInputs();
    updateSessionUrl(null, true);
    toast.success('已退出登录');
  }

  return (
    <div
      className={`app-shell h-screen min-h-screen min-w-0 overflow-hidden bg-canvas text-text-primary${sessionSidebarOpen ? '' : ' app-shell--sidebar-collapsed'}`}
    >
      {authUser&&<DeletionNotice userId={authUser.id}/>}
      <Sidebar
        serviceState={serviceState}
        serviceLabel=""
        sidebarOpen={sessionSidebarOpen}
        mobileNavOpen={mobileNavOpen}
        onClose={() => setMobileNavOpen(false)}
        projectNav={
          authUser ? (
            <ProjectNav
              key={authUser.id}
              activeProjectId={projectId ?? undefined}
              homeProjectId={homeMode === 'home' ? homeId : null}
              selectedSessionId={selectedSessionId}
              userId={authUser.id}
              revision={revision}
              pendingSessions={pendingSessions}
              sessionStatuses={sessionStatuses}
              open={openProject}
              onNewSession={startProjectChat}
              onSelectSession={(s) => {
                rememberProjectSession(s);
                selectSession(s.id);
              }}
              onRenameSession={(sessionId, title) => modifySession(sessionId, { title })}
              onDeleteSession={(session) => setDeleteTarget(session)}
              onProjectUpdated={(updated) => {
                if (projectView?.id === updated.id) setProjectView(updated);
                refreshProjects((n) => n + 1);
              }}
              onProjectArchived={(archived) => {
                if (projectView?.id === archived.id) setProjectView(archived);
                refreshProjects((n) => n + 1);
              }}
            />
          ) : null
        }
        sessions={sessions.filter((s) => !s.projectId)}
        selectedSessionId={selectedSessionId ?? homeId}
        pendingSessions={pendingSessions}
        sessionStatuses={sessionStatuses}
        onNew={startDraft}
        onOpenSearch={() => {
          setSearchDialogInitialQuery('');
          setSearchDialogOpen(true);
        }}
        onSelect={selectSession}
        onDelete={(sessionId) => {
          const target = sessions.find((session) => session.id === sessionId);
          if (target) setDeleteTarget(target);
        }}
        onRename={(sessionId, title) => modifySession(sessionId, { title })}
        onTogglePin={(sessionId, isPinned) => void modifySession(sessionId, { isPinned })}
        authUser={authUser}
        onRequestLogin={() => setLoginOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onLogout={() => void handleLogout()}
      />
      {mobileNavOpen ? (
        <button
          className="mobile-backdrop"
          type="button"
          aria-label="关闭会话栏"
          onClick={() => setMobileNavOpen(false)}
        />
      ) : null}
      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>删除会话</DialogTitle>
            <DialogDescription>
              确定删除“{deleteTarget?.title ?? '未命名会话'}
              ”吗？会话中的消息、报告和证据也会一并删除。
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogCancel>取消</DialogCancel>
            <DialogAction
              className="ui-dialog-action--destructive"
              type="button"
              onClick={() => {
                if (!deleteTarget) return;
                const sessionId = deleteTarget.id;
                setDeleteTarget(null);
                void removeSession(sessionId);
              }}
            >
              删除
            </DialogAction>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <SettingsDialog
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        authUser={authUser}
        onAuthUserChange={setAuthUser}
        onLogout={() => {
          setSettingsOpen(false);
          clearAllSessionDrafts();
          setPromptState('');
          setAuthUser(null);
          setSessions([]);
          setSelectedSession(null);
          resetSessionCache();
          clearAllPendingInputs();
          updateSessionUrl(null, true);
          toast.success('已退出登录');
        }}
        onRequestLogin={() => {
          setSettingsOpen(false);
          setLoginOpen(true);
        }}
        onProjectsChanged={() => refreshProjects((n) => n + 1)}
        onOpenProject={openProject}
      />
      <SearchDialog
        open={searchDialogOpen}
        onOpenChange={setSearchDialogOpen}
        initialQuery={searchDialogInitialQuery}
        sessions={sessions}
        currentSessionId={selectedSessionId}
        currentSessionTitle={uiState.label}
        currentConversation={uiState.conversation}
        authenticated={Boolean(authUser)}
        onSelectSession={(sessionId) => selectSession(sessionId)}
        onJumpToMessage={(target) => void handleJumpToMessage(target)}
      />
      <LoginDialog
        open={loginOpen}
        onOpenChange={(open) => {
          setLoginOpen(open);
          if (!open) {
            if (skipClearPendingOnLoginCloseRef.current) {
              skipClearPendingOnLoginCloseRef.current = false;
            } else {
              pendingSubmitTaskRef.current = null;
            }
          }
        }}
        onLoggedIn={(user) => {
          skipClearPendingOnLoginCloseRef.current = true;
          setAuthUser(user);
          setLoginOpen(false);
          toast.success('登录成功');
        }}
      />
      <main className="main-shell my-2 mr-2 flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl bg-surface">
        <AgentSplitLayout
          workbenchPresent={workbenchPresent}
          workbenchOpen={workbenchOpen}
          initialView={panelState?.activeView}
          waiting={Boolean(uiState.activeInterrupt)}
          onWorkbenchClose={() => dispatchPanel({ type: 'close' })}
          conversation={
            <section className="conversation-column">
              <header className="topbar flex min-h-14 items-center gap-2.5 bg-surface px-5 text-text-primary max-[720px]:min-h-[58px] max-[720px]:px-4">
                <button
                  className="icon-button open-mobile-nav"
                  type="button"
                  aria-label="打开会话栏"
                  title="打开会话栏"
                  onClick={() => setMobileNavOpen(true)}
                >
                  <Menu size={18} />
                </button>
                <div className="task-title flex min-w-0 flex-1 items-center gap-2 max-[720px]:flex-col max-[720px]:items-start max-[720px]:gap-0.5">
                  <SessionSidebarToggleButton
                    open={sessionSidebarOpen}
                    onToggle={toggleSessionSidebar}
                  />
                  {project && selectedSessionId ? (
                    <ProjectCrumb
                      key={selectedSessionId}
                      project={project}
                      sessionId={selectedSessionId}
                      open={openProject}
                    />
                  ) : project && !selectedSessionId && homeMode === 'chat' ? (
                    <button
                      type="button"
                      className="pw-action min-w-0"
                      onClick={() => openProject(project)}
                    >
                      <ProjectIcon project={project} />
                      <span className="truncate">{project.name}</span>
                    </button>
                  ) : null}
                  <span className="task-title__label min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-content font-medium">
                    {uiState.label}
                  </span>
                </div>
                <WorkbenchOpenButton
                  hint={
                    !workbenchOpen &&
                    uiState.workbench &&
                    !uiState.autoOpenSuppressedRunIds?.includes(uiState.workbench.runId)
                      ? AGENT_UI_COPY.openWorkbenchLabel
                      : undefined
                  }
                  disabled={!workbenchPresent || workbenchOpen}
                  title={
                    !workbenchPresent
                      ? AGENT_UI_COPY.openWorkbenchUnavailable
                      : workbenchOpen
                        ? AGENT_UI_COPY.workbenchAlreadyOpen
                        : AGENT_UI_COPY.openWorkbench
                  }
                  onClick={openCurrentWorkbenchPanel}
                />
              </header>
              <WorkspaceCall.Provider value={focusedCall(panelState)}>
              <ProjectReplyTarget.Provider value={project && selectedSessionId && !isSharedSessionView ? {id:project.id,name:project.name,sessionId:selectedSessionId}:null}>
              <Conversation
                projectHeading={
                  homeId && project && homeMode === 'home' ? (
                    <ProjectHeading userId={authUser?.id??""}
                      project={project}
                      save={(p) => {
                        setProjectView(p);
                        refreshProjects((n) => n + 1);
                      }}
                    />
                  ) : undefined
                }
                projectAssets={
                  homeId && project && homeMode === 'home' ? (
                    <ProjectAssets key={homeId} id={homeId} />
                  ) : undefined
                }
                scopeKey={selectedSessionId ?? draftKey}
                sessionId={selectedSessionId}
                sessionLoading={sessionContentLoading}
                state={
                  uiState.workbench
                    ? { ...uiState, workbench: { ...uiState.workbench, open: workbenchOpen } }
                    : uiState
                }
                findOpen={findOpen}
                findQuery={findQuery}
                findTargetMessageId={findTargetMessageId}
                onFindOpenChange={setFindOpen}
                onFindQueryChange={setFindQuery}
                onFindTargetHandled={() => setFindTargetMessageId(null)}
                onOpenGlobalSearch={(initialQuery) => {
                  setSearchDialogInitialQuery(initialQuery);
                  setSearchDialogOpen(true);
                }}
                onLoadOlderUntilMessage={
                  selectedSessionId
                    ? (messageId) => loadOlderUntilMessage(selectedSessionId, messageId)
                    : undefined
                }
                error={error}
                onDismissError={() => setError(null)}
                onReconnect={
                  reconnectRunId && selectedSessionId
                    ? () => {
                        setError(null);
                        setReconnectRunId(null);
                        void observeRun(selectedSessionId, reconnectRunId);
                      }
                    : undefined
                }
                onFocusWorkbench={focusCurrentWorkbench}
                onLoadOlder={
                  selectedSessionId && sessionNextBefore[selectedSessionId]
                    ? () => void loadOlderMessages(selectedSessionId)
                    : undefined
                }
                loadingOlder={Boolean(
                  selectedSessionId && loadingOlderSessions.has(selectedSessionId),
                )}
                prompt={prompt}
                submitting={submitting}
                serviceState={serviceState}
                  hideComposer={isSharedSessionView || Boolean(homeId && !project)}
                composerMode={submitting && !uiState.activeInterrupt ? 'steer' : 'new-run'}
                pendingInputs={pendingInputs}
                onPromotePending={
                  submitting
                    ? async (inputId) => {
                        const sessionId = selectedSessionIdRef.current;
                        const updated = (await promotePendingInput(
                          inputId,
                        )) as PendingUserInputView;
                        if (!sessionId) return;
                        setSessionPendingInputs(sessionId, (current) =>
                          uniquePendingInputs(
                            current.map((item) => (item.id === inputId ? updated : item)),
                          ),
                        );
                        setSessionStates((current) => {
                          const target = current[sessionId];
                          if (
                            !target ||
                            target.conversation.some(
                              (item) => item.kind === 'user' && item.pendingInputId === inputId,
                            )
                          )
                            return current;
                          return {
                            ...current,
                            [sessionId]: {
                              ...target,
                              conversation: [
                                ...target.conversation,
                                {
                                  id: `pending-user-${inputId}`,
                                  kind: 'user' as const,
                                  content: updated.content,
                                  pendingInputId: inputId,
                                  pendingState: 'steer_pending' as const,
                                  createdAt: new Date().toISOString(),
                                },
                              ],
                            },
                          };
                        });
                      }
                    : undefined
                }
                onCancelPending={async (inputId) => {
                  const sessionId = selectedSessionIdRef.current;
                  try {
                    const updated = (await cancelPendingInput(inputId)) as PendingUserInputView;
                    if (sessionId) {
                      setSessionPendingInputs(sessionId, (current) =>
                        uniquePendingInputs(
                          current.map((item) => (item.id === inputId ? updated : item)),
                        ),
                      );
                    }
                    return true;
                  } catch (requestError) {
                    setError(getErrorMessage(requestError));
                    return false;
                  }
                }}
                onSendPending={async (inputId) => {
                  const sessionId = selectedSessionIdRef.current;
                  if (!sessionId) return;
                  const input = (
                    pendingInputsBySessionRef.current[sessionId] ?? EMPTY_PENDING_INPUTS
                  ).find((item) => item.id === inputId);
                  if (!input) return;
                  try {
                    const run = await sendPendingInput(inputId);
                    setSessionPendingInputs(sessionId, (current) =>
                      current.filter((item) => item.id !== inputId),
                    );
                    setSessionStates((current) => {
                      const target = current[sessionId];
                      if (!target) return current;
                      if (target.conversation.some((item) => item.id === run.userMessageId))
                        return current;
                      return {
                        ...current,
                        [sessionId]: {
                          ...startRun(target, run.runId),
                          conversation: [
                            ...target.conversation,
                            {
                              id: run.userMessageId,
                              kind: 'user' as const,
                              content: input.content,
                              createdAt: new Date().toISOString(),
                            },
                          ],
                        },
                      };
                    });
                    setSessionPending(sessionId, true);
                    void observeRun(sessionId, run.runId);
                  } catch (requestError) {
                    setError(getErrorMessage(requestError));
                  }
                }}
                reasoningEffort={reasoningEffort}
                models={models}
                selectedModel={selectedModel}
                onModelChange={(modelId) => {
                  const model = models.find((candidate) => candidate.id === modelId);
                  if (!model) return;
                  setSelectedModel(model.id);
                  if (!model.reasoning.levels.includes(reasoningEffort))
                    setReasoningEffort(model.reasoning.default);
                }}
                onReasoningEffortChange={setReasoningEffort}
                selectedSkills={selectedSkills}
                onSkillsChange={setSelectedSkills}
                pptMode={pptMode}
                pptStyleId={pptStyleId}
                onTogglePptMode={handleTogglePptMode}
                onSelectPptStyle={setPptStyleId}
                attachments={attachments}
                attachmentUploading={attachmentUploading}
                onAttachmentSelected={enqueueAttachments}
                onAttachmentRemove={removeAttachment}
                onAttachmentRetry={(fileId) => void retryAttachment(fileId)}
                onAttachmentCancel={removeAttachment}
                onPromptChange={setPromptForScope}
                onSubmit={(event, promptOverride) => void handleSubmit(event, promptOverride)}
                onRetryPrompt={(retryText) =>
                  void handleSubmit({ preventDefault() {} } as FormEvent<HTMLFormElement>, retryText)
                }
                onRegenerate={(assistantMessageId, promptText) =>
                  void handleRegenerate(assistantMessageId, promptText)
                }
                onFeedback={(messageId, feedback) => {
                  const sessionId = selectedSessionIdRef.current;
                  if (!sessionId) return;
                  setSessionStates((current) => {
                    const target = current[sessionId];
                    if (!target) return current;
                    return {
                      ...current,
                      [sessionId]: {
                        ...target,
                        conversation: target.conversation.map((entry) =>
                          entry.kind === 'assistant' && entry.id === messageId
                            ? { ...entry, feedback: feedback ?? undefined }
                            : entry,
                        ),
                      },
                    };
                  });
                  if (feedback) {
                    void submitMessageFeedback(sessionId, messageId, feedback)
                      .then((res) => {
                        setSessionStates((current) => {
                          const target = current[sessionId];
                          if (!target) return current;
                          return {
                            ...current,
                            [sessionId]: {
                              ...target,
                              conversation: target.conversation.map((entry) =>
                                entry.kind === 'assistant' && entry.id === messageId
                                  ? { ...entry, feedback: res.feedback }
                                  : entry,
                              ),
                            },
                          };
                        });
                      })
                      .catch((err) => {
                        toast.error(getErrorMessage(err));
                      });
                  } else {
                    void deleteMessageFeedback(sessionId, messageId).catch((err) => {
                      toast.error(getErrorMessage(err));
                    });
                  }
                }}
                onCancel={() => void handleCancel()}
                onClarificationRespond={(interruptId, answer) =>
                  void handleClarificationResponse(interruptId, answer)
                }
                onApprovalSubmit={(interruptId, decisions) =>
                  void handleApprovalResponse(interruptId, decisions)
                }
              />
              </ProjectReplyTarget.Provider>
              </WorkspaceCall.Provider>
            </section>
          }
          workbench={
            panelState ? (
              <WorkbenchShell
                key={panelState.runId}
                offsets={panelOffsets}
                state={panelState}
                resumeText={resumeLabel(uiState)}
                thisRunOnly={uiState.panel?.thisRunOnly}

                onDownloadAll={
                  selectedSessionId
                    ? (selection) => downloadSessionArtifactsBundle(selectedSessionId, selection)
                    : undefined
                }
                onReviseArtifact={beginArtifactRevision}
                onRestoreArtifact={(artifact) => void restoreArtifactVersion(artifact)}
                onArtifactDetailClose={() => dispatchPanel({ type: 'all' })}
                onSelectArtifact={(artifactId) =>
                  dispatchPanel({
                    type: 'focus',
                    target: { kind: 'artifact', artifactId, runId: panelState.runId },
                  })
                }
                onScope={(scope) => dispatchPanel({ type: 'scope', scope })}
                onViewChange={(view) => dispatchPanel({ type: 'tab', view })}
                onExecutionSelect={(tool) =>
                  dispatchPanel({
                    type: 'focus',
                    target: {
                      kind: 'tool_call',
                      runId: panelState.runId,
                      stepId: tool.stepId,
                      toolCallId: tool.toolCallId,
                    },
                  })
                }
                onReturnToDesk={() => dispatchPanel({ type: 'desk' })}
                onResumeAutoFollow={() => dispatchPanel({ type: 'latest' })}
                onClose={() => dispatchPanel({ type: 'close' })}
              />
            ) : null
          }
        />
      </main>
    </div>
  );
}

// 渲染仅开发环境可用的 fixture 状态切换器。
export function PreviewSwitcher({ active }: { active: PreviewState }) {
  return (
    <div className="preview-switcher" role="navigation" aria-label="预览状态">
      <span className="preview-switcher__label">Mock</span>
      <div className="preview-switcher__states">
        {PREVIEW_STATES.map((item) => (
          <a
            key={item.id}
            className={`preview-chip ${active === item.id ? 'is-active' : ''}`}
            href={`/agent/preview?state=${item.id}`}
            aria-current={active === item.id ? 'page' : undefined}
          >
            {item.label}
          </a>
        ))}
      </div>
    </div>
  );
}

const PREVIEW_SIDEBAR_SESSIONS: SessionSummary[] = [
  {
    id: 'preview-session-running',
    title: '行业深度调研与对比',
    status: 'active',
    isPinned: true,
    createdAt: '2026-12-03T02:00:00.000Z',
    updatedAt: '2026-12-03T02:20:00.000Z',
  },
  {
    id: 'preview-session-waiting',
    title: '季度财务数据核对（待确认）',
    status: 'active',
    isPinned: false,
    createdAt: '2026-12-03T01:30:00.000Z',
    updatedAt: '2026-12-03T01:50:00.000Z',
  },
  {
    id: 'preview-session-paused',
    title: '产品发布页生成（已暂停）',
    status: 'active',
    isPinned: false,
    createdAt: '2026-12-03T01:00:00.000Z',
    updatedAt: '2026-12-03T01:20:00.000Z',
  },
  {
    id: 'preview-session-failed',
    title: '竞品抓取出错示例',
    status: 'active',
    isPinned: false,
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:15:00.000Z',
  },
];

const PREVIEW_SIDEBAR_STATUSES: Record<
  string,
  'running' | 'waiting_for_user' | 'paused' | 'failed'
> = {
  'preview-session-running': 'running',
  'preview-session-waiting': 'waiting_for_user',
  'preview-session-paused': 'paused',
  'preview-session-failed': 'failed',
};

// 管理开发预览中的对话与 Workbench 状态转换。
export function AppShell({ previewState }: { previewState?: AgentUiState }) {
  const [serviceState, setServiceState] = useState<ServiceState>(
    previewState ? 'ready' : 'checking',
  );
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(Boolean(previewState?.previewSubmitting));
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [uiState, setUiState] = useState<WebSession>(previewState ?? makeFixture('empty'));

  useEffect(() => {
    if (previewState) return;
    const controller = new AbortController();
    void getReadiness(controller.signal)
      .then(() => setServiceState('ready'))
      .catch(() => setServiceState('unavailable'));
    return () => controller.abort();
  }, [previewState]);

  const composerMode =
    submitting && !uiState.activeInterrupt ? ('steer' as const) : ('new-run' as const);

  function dispatchPanel(action: PanelAction) {
    setUiState((current) => changePanel(current, action));
  }
  function openWorkbenchPanel() {
    dispatchPanel({ type: 'open' });
  }
  function focusWorkbench(target: WorkbenchFocusTarget) {
    dispatchPanel({ type: 'focus', target });
  }

  // 处理预览输入，追加一组不调用生产 API 的本地消息。
  async function handleSubmit(event: FormEvent<HTMLFormElement>, promptOverride?: string) {
    event.preventDefault();
    const task = (promptOverride ?? prompt).trim();
    if (!task || submitting) return;
    setSubmitting(true);
    setError(null);
    setPrompt('');
    if (previewState) {
      const now = Date.now();
      setUiState((current) => ({
        ...current,
        label: current.conversation.length
          ? current.label
          : task.slice(0, AGENT_PROTOCOL_LIMITS.sessionTitleMaxLength),
        conversation: [
          ...current.conversation,
          { id: `u-${now}`, kind: 'user', content: task, createdAt: new Date().toISOString() },
          {
            id: `a-${now}`,
            kind: 'assistant',
            blocks: [
              { id: `a-${now}-text-1`, type: 'text', content: '这是开发预览中的本地回复。' },
            ],
          },
        ],
      }));
      setSubmitting(false);
      return;
    }
    setSubmitting(false);
  }

  const serviceLabel = SERVICE_STATE_LABELS[serviceState];
  const panelState = visibleWorkbench(uiState);
  const workbenchPresent = Boolean(panelState);
  const workbenchOpen = Boolean(panelState?.open && workbenchPresent);
  const { sessionSidebarOpen, toggleSessionSidebar } = useWorkbenchSidebar(workbenchOpen);
  const previewWaitingForUser =
    Boolean(uiState.activeInterrupt ?? uiState.workbench?.activeInterrupt) ||
    uiState.workbench?.activityStatus === 'waiting_for_user';

  useDocumentTitleStatus({
    hasRunning: submitting,
    hasWaitingForUser: previewWaitingForUser,
    baseTitle: APP_BRAND.name,
  });

  useEffect(() => {
    const handlePreviewShortcuts = (event: KeyboardEvent) => {
      if (settingsOpen) return;
      const mod = event.metaKey || event.ctrlKey;
      if (!mod || event.altKey || event.shiftKey) return;
      if (event.key === '.') {
        event.preventDefault();
        setUiState((current) =>
          changePanel(current, { type: visibleWorkbench(current)?.open ? 'close' : 'open' }),
        );
      }
    };
    document.addEventListener('keydown', handlePreviewShortcuts);
    return () => document.removeEventListener('keydown', handlePreviewShortcuts);
  }, [settingsOpen]);

  return (
    <div
      className={`app-shell h-screen min-h-screen min-w-0 overflow-hidden bg-canvas text-text-primary${sessionSidebarOpen ? '' : ' app-shell--sidebar-collapsed'}`}
    >
      <Sidebar
        serviceState={serviceState}
        serviceLabel={serviceLabel}
        sidebarOpen={sessionSidebarOpen}
        mobileNavOpen={mobileNavOpen}
        onClose={() => setMobileNavOpen(false)}
        sessions={previewState ? PREVIEW_SIDEBAR_SESSIONS : undefined}
        selectedSessionId={previewState ? 'preview-session-running' : undefined}
        sessionStatuses={previewState ? PREVIEW_SIDEBAR_STATUSES : undefined}
        onOpenSettings={() => setSettingsOpen(true)}
      />
      {mobileNavOpen ? (
        <button
          className="mobile-backdrop"
          type="button"
          aria-label="关闭会话栏"
          onClick={() => setMobileNavOpen(false)}
        />
      ) : null}
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      <main className="main-shell flex h-screen min-h-0 min-w-0 flex-col overflow-hidden bg-surface">
        <AgentSplitLayout
          workbenchPresent={workbenchPresent}
          workbenchOpen={workbenchOpen}
          initialView={panelState?.activeView}
          waiting={Boolean(uiState.activeInterrupt)}
          onWorkbenchClose={() => dispatchPanel({ type: 'close' })}
          conversation={
            <section className="conversation-column">
              <header className="topbar flex min-h-14 items-center gap-2.5 bg-surface px-5 text-text-primary max-[720px]:min-h-[58px] max-[720px]:px-4">
                <button
                  className="icon-button open-mobile-nav"
                  type="button"
                  aria-label="打开会话栏"
                  title="打开会话栏"
                  onClick={() => setMobileNavOpen(true)}
                >
                  <Menu size={18} />
                </button>
                <div className="task-title flex min-w-0 flex-1 items-center gap-2 max-[720px]:flex-col max-[720px]:items-start max-[720px]:gap-0.5">
                  <SessionSidebarToggleButton
                    open={sessionSidebarOpen}
                    onToggle={toggleSessionSidebar}
                  />
                  <span className="task-title__label min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-content font-medium">
                    {uiState.label}
                  </span>
                  {uiState.subtitle ? (
                    <span className="task-title__meta">{uiState.subtitle}</span>
                  ) : null}
                </div>
                <WorkbenchOpenButton
                  disabled={!workbenchPresent || workbenchOpen}
                  title={
                    !workbenchPresent
                      ? AGENT_UI_COPY.openWorkbenchUnavailable
                      : workbenchOpen
                        ? AGENT_UI_COPY.workbenchAlreadyOpen
                        : AGENT_UI_COPY.openWorkbench
                  }
                  onClick={openWorkbenchPanel}
                />
              </header>
              <WorkspaceCall.Provider value={focusedCall(panelState)}>
              <Conversation
                scopeKey="preview"
                state={
                  uiState.workbench
                    ? { ...uiState, workbench: { ...uiState.workbench, open: workbenchOpen } }
                    : uiState
                }
                error={error}
                onDismissError={() => setError(null)}
                onFocusWorkbench={(target) => focusWorkbench(target)}
                prompt={prompt}
                submitting={submitting}
                serviceState={serviceState}
                composerMode={composerMode}
                pendingInputs={uiState.pendingInputs}
                onPromptChange={setPrompt}
                onSubmit={handleSubmit}
                onRetryPrompt={(retryText) =>
                  void handleSubmit({ preventDefault() {} } as FormEvent<HTMLFormElement>, retryText)
                }
                onRegenerate={(assistantMessageId) => {
                  const now = Date.now();
                  setUiState((current) => ({
                    ...current,
                    conversation: current.conversation.map((entry) =>
                      entry.kind === 'assistant' && entry.id === assistantMessageId
                        ? {
                            ...entry,
                            deliveryStatus: 'completed' as const,
                            error: undefined,
                            feedback: undefined,
                            blocks: [
                              {
                                id: `a-${now}-regen-text`,
                                type: 'text' as const,
                                content: '这是开发预览中重新生成的本地回复（已覆盖上一条）。',
                              },
                            ],
                          }
                        : entry,
                    ),
                  }));
                }}
                onFeedback={(messageId, feedback) => {
                  setUiState((current) => ({
                    ...current,
                    conversation: current.conversation.map((entry) =>
                      entry.kind === 'assistant' && entry.id === messageId
                        ? { ...entry, feedback: feedback ?? undefined }
                        : entry,
                    ),
                  }));
                }}
              />
              </WorkspaceCall.Provider>
            </section>
          }
          workbench={
            panelState ? (
              <WorkbenchShell
                key={panelState.runId}
                state={panelState}
                resumeText={resumeLabel(uiState)}
                thisRunOnly={uiState.panel?.thisRunOnly}

                onDownloadAll={() => toast('预览模式不支持实际打包下载')}
                onArtifactDetailClose={() => dispatchPanel({ type: 'all' })}
                onSelectArtifact={(artifactId) =>
                  dispatchPanel({
                    type: 'focus',
                    target: { kind: 'artifact', artifactId, runId: panelState.runId },
                  })
                }
                onScope={(scope) => dispatchPanel({ type: 'scope', scope })}
                onViewChange={(view) => dispatchPanel({ type: 'tab', view })}
                onExecutionSelect={(tool) =>
                  dispatchPanel({
                    type: 'focus',
                    target: {
                      kind: 'tool_call',
                      runId: panelState.runId,
                      stepId: tool.stepId,
                      toolCallId: tool.toolCallId,
                    },
                  })
                }
                onReturnToDesk={() => dispatchPanel({ type: 'desk' })}
                onResumeAutoFollow={() => dispatchPanel({ type: 'latest' })}
                onClose={() => dispatchPanel({ type: 'close' })}
              />
            ) : null
          }
        />
      </main>
    </div>
  );
}

// 渲染会话导航和当前本地工作区身份。
function Sidebar({
  projectNav,
  serviceState,
  serviceLabel,
  sidebarOpen,
  mobileNavOpen,
  onClose,
  sessions,
  selectedSessionId,
  pendingSessions,
  sessionStatuses,
  onNew,
  onOpenSearch,
  onSelect,
  onDelete,
  onRename,
  onTogglePin,
  onOpenSettings,
  authUser = null,
  onRequestLogin,
  onLogout,
}: {
  serviceState: ServiceState;
  serviceLabel: string;
  sidebarOpen: boolean;
  mobileNavOpen: boolean;
  onClose: () => void;
  projectNav?: React.ReactNode;
  sessions?: SessionSummary[];
  selectedSessionId?: string | null;
  pendingSessions?: Record<string, boolean>;
  sessionStatuses?: Record<string, 'running' | 'waiting_for_user' | 'paused' | 'failed'>;
  onNew?: () => void;
  onOpenSearch?: () => void;
  onSelect?: (sessionId: string) => void;
  onDelete?: (sessionId: string) => void;
  onRename?: (sessionId: string, title: string) => Promise<void>;
  onTogglePin?: (sessionId: string, isPinned: boolean) => void;
  onOpenSettings?: () => void;
  authUser?: AuthUserView | null;
  onRequestLogin?: () => void;
  onLogout?: () => void;
}) {
  const theme = useDocumentTheme();
  // 菜单状态同时保存目标会话和视口坐标，避免菜单受侧栏滚动裁剪。
  const [menuSessionId, setMenuSessionId] = useState<string | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<{ top: number; left: number } | null>(null);
  // 重命名状态独立于操作菜单，关闭菜单后仍可完成对话框提交。
  const [moving,setMoving]=useState<SessionSummary>();
  const [editingSession, setEditingSession] = useState<SessionSummary | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);
  const sortedSessions = sessions ? sortSessionSummaries(sessions) : [];
  const pinnedSessions = sortedSessions.filter((session) => session.isPinned);
  const recentSessions = sortedSessions.filter((session) => !session.isPinned);
  const sessionGroups: Array<{ id: string; label: string; sessions: SessionSummary[] }> = [
    ...(pinnedSessions.length ? [{ id: 'pinned', label: '置顶', sessions: pinnedSessions }] : []),
    ...(recentSessions.length ? [{ id: 'recent', label: '最近', sessions: recentSessions }] : []),
  ];

  // 在菜单外点击或按 Escape 时关闭临时操作界面。
  useEffect(() => {
    function closeTransientUi(event: PointerEvent | KeyboardEvent): void {
      if (event instanceof KeyboardEvent && event.key === 'Escape') {
        setMenuSessionId(null);
        setMenuAnchor(null);
        if (!savingTitle) setEditingSession(null);
        return;
      }
      if (
        event instanceof PointerEvent &&
        !(event.target as Element).closest('.session-actions, .session-menu')
      ) {
        setMenuSessionId(null);
        setMenuAnchor(null);
      }
    }
    document.addEventListener('pointerdown', closeTransientUi);
    document.addEventListener('keydown', closeTransientUi);
    return () => {
      document.removeEventListener('pointerdown', closeTransientUi);
      document.removeEventListener('keydown', closeTransientUi);
    };
  }, [savingTitle]);

  // 打开重命名对话框并预填当前标题。
  function openRename(session: SessionSummary): void {
    setMenuSessionId(null);
    setMenuAnchor(null);
    setEditingSession(session);
    setEditTitle(session.title);
  }

  // 将菜单锚定到更多按钮下方，必要时先滚动列表为菜单留出空间。
  function toggleSessionMenu(sessionId: string, event: ReactMouseEvent<HTMLButtonElement>): void {
    if (menuSessionId === sessionId) {
      setMenuSessionId(null);
      setMenuAnchor(null);
      return;
    }
    const button = event.currentTarget;
    const list = button.closest('.session-list');
    const initialRect = button.getBoundingClientRect();
    const overflow = initialRect.bottom + 142 - window.innerHeight;

    const openAtCurrentPosition = () => {
      const rect = button.getBoundingClientRect();
      setMenuAnchor({
        top: rect.bottom + 6,
        left: Math.max(8, Math.min(rect.right - 154, window.innerWidth - 162)),
      });
      setMenuSessionId(sessionId);
    };

    if (overflow > 0 && list) {
      list.scrollBy({ top: overflow + 8 });
      requestAnimationFrame(openAtCurrentPosition);
    } else {
      openAtCurrentPosition();
    }
  }

  // 校验并提交新的会话名称。
  async function submitRename(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const title = editTitle.replace(/\s+/g, ' ').trim();
    if (
      !editingSession ||
      !title ||
      title.length > AGENT_PROTOCOL_LIMITS.sessionTitleMaxLength ||
      title === editingSession.title
    )
      return;
    setSavingTitle(true);
    try {
      await onRename?.(editingSession.id, title);
      setEditingSession(null);
    } finally {
      setSavingTitle(false);
    }
  }

  return (
    <>
      <aside
        inert={!sidebarOpen && !mobileNavOpen}
        className={`session-sidebar flex h-screen min-h-screen min-w-0 flex-col overflow-hidden bg-sidebar max-[720px]:fixed max-[720px]:inset-y-0 max-[720px]:left-0 max-[720px]:z-20 max-[720px]:w-[min(286px,86vw)] max-[720px]:-translate-x-[102%] max-[720px]:transition-transform ${mobileNavOpen ? 'session-sidebar--open max-[720px]:translate-x-0' : ''}`}
      >
        <div className="session-sidebar__inner flex h-full min-h-0 w-[252px] min-w-[252px] flex-col p-[22px_0_16px_14px]">
        <div className="brand-row flex items-center gap-2.5 px-2 pb-7 pr-[22px]">
          <img
            className="brand-logo h-12 w-auto max-w-[min(240px,calc(100%-36px))] shrink object-contain object-left"
            src={theme === 'dark' ? APP_BRAND.logoDarkSrc : APP_BRAND.logoLightSrc}
            alt={APP_BRAND.name}
            height={48}
            decoding="async"
          />
          <button
            className="icon-button close-mobile-nav"
            type="button"
            aria-label="关闭会话栏"
            title="关闭会话栏"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
        <div className="sidebar-heading flex items-center justify-between px-2 pb-2 pr-[22px] text-ui-xs font-medium uppercase tracking-[0.05em] text-text-muted">
          <span>会话</span>
          <div className="sidebar-heading__actions">
            {onOpenSearch ? (
              <button
                className="icon-button"
                type="button"
                aria-label="搜索会话与消息"
                title="搜索会话与消息 (⌘K)"
                onClick={onOpenSearch}
              >
                <Search size={17} />
              </button>
            ) : null}
            <button
              className="icon-button"
              type="button"
              aria-label="新建会话"
              title="新建会话 (⌘⇧O)"
              onClick={onNew}
            >
              <Plus size={18} />
            </button>
          </div>
        </div>
        <div
          className="session-list min-h-0 flex-1 overflow-y-auto pr-1.5 pb-[140px]"
          onMouseEnter={(event) => event.currentTarget.classList.add('is-scroll-active')}
          onMouseLeave={(event) => event.currentTarget.classList.remove('is-scroll-active')}
        >
            {projectNav}
          {sessions && selectedSessionId === null ? (
            <div className="session-row">
              <button className="session-item is-active mb-0.5 flex min-h-9 w-full items-center gap-2 rounded-control border border-transparent bg-surface-hover px-2.5 py-2 pr-12 text-left text-text-primary transition-colors hover:bg-surface-hover">
                <span className="session-item__title min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-content font-normal">
                  {AGENT_UI_COPY.defaultSessionTitle}
                </span>
              </button>
            </div>
          ) : null}
          {sessions ? (
            sessionGroups.map((group) => (
              <section className="session-group" key={group.id} aria-label={group.label}>
                <div className="session-group__heading">{group.label}</div>
                {group.sessions.map((session) => {
                  const status =
                    sessionStatuses?.[session.id] ??
                    (pendingSessions?.[session.id] ? 'running' : undefined);
                  const statusLabel =
                    status === 'waiting_for_user'
                      ? `${session.title}，等待你的操作`
                      : status === 'paused'
                        ? `${session.title}，已暂停`
                        : status === 'failed'
                          ? `${session.title}，上次回答未完成`
                          : status === 'running'
                            ? `${session.title}，正在生成回复`
                            : session.title;
                  return (
                  <div className="session-row" key={session.id}>
                    <button
                      {...sessionDrag(session)}
                      className={`session-item mb-0.5 flex min-h-9 w-full items-center gap-2 rounded-control border border-transparent px-2.5 py-2 pr-12 text-left text-text-primary transition-colors hover:bg-surface-hover ${selectedSessionId === session.id ? 'is-active bg-surface-hover' : ''}`}
                      type="button"
                      onClick={() => onSelect?.(session.id)}
                      aria-label={statusLabel}
                    >
                      {status === 'running' ? (
                        <span className="activity-bars session-activity" aria-hidden="true">
                          <i />
                          <i />
                          <i />
                        </span>
                      ) : status === 'waiting_for_user' ? (
                        <span
                          className="session-status-dot session-status-dot--waiting"
                          aria-hidden="true"
                        />
                      ) : status === 'paused' ? (
                        <span
                          className="session-status-dot session-status-dot--paused"
                          aria-hidden="true"
                        />
                      ) : status === 'failed' ? (
                        <span
                          className="session-status-dot session-status-dot--failed"
                          aria-hidden="true"
                        />
                      ) : null}
                      <span className="session-item__title min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-content font-normal">
                        {session.title}
                      </span>
                    </button>
                    <div className="session-actions">
                      <button
                        className="session-more icon-button icon-button--small"
                        type="button"
                        aria-label={`更多操作 ${session.title}`}
                        aria-haspopup="menu"
                        aria-expanded={menuSessionId === session.id}
                        title="更多操作"
                        onClick={(event) => toggleSessionMenu(session.id, event)}
                      >
                        <Ellipsis size={16} />
                      </button>
                    </div>
                  </div>
                  );
                })}
              </section>
            ))
          ) : (
            <>
              <button
                className="session-item is-active mb-0.5 flex min-h-9 w-full items-center gap-2 rounded-control border border-transparent bg-surface-hover px-2.5 py-2 pr-12 text-left text-text-primary transition-colors hover:bg-surface-hover"
                type="button"
              >
                <span className="session-item__title min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-content font-normal">
                  {AGENT_UI_COPY.defaultSessionTitle}
                </span>
              </button>
              <div className="sidebar-section mt-6 flex items-center justify-between px-2 pb-2 pr-[22px] text-ui-xs font-medium uppercase tracking-[0.05em] text-text-muted">
                <span>最近</span>
              </div>
              <div className="sessions-empty">
                <span>暂无其他会话</span>
              </div>
            </>
          )}
          {sessions && sessions.length === 0 && selectedSessionId !== null ? (
            <div className="sessions-empty">
              <span>暂无会话</span>
            </div>
          ) : null}
        </div>
        <div className="sidebar-footer mt-auto">
          {serviceLabel ? (
            <div className="sidebar-footer__status text-ui-xs text-text-muted">
              <span className={`status-dot status-dot--${serviceState}`} aria-hidden="true" />
              <span>{serviceLabel}</span>
              <span className="local-badge">本地</span>
            </div>
          ) : null}
          <div className="sidebar-footer-actions">
            <SidebarUserMenu
              authUser={authUser}
              onRequestLogin={onRequestLogin}
              onOpenSettings={onOpenSettings}
              onLogout={onLogout}
            />
          </div>
        </div>
        </div>
      </aside>
      {menuSessionId && menuAnchor && sessions
        ? (() => {
            const session = sessions.find((item) => item.id === menuSessionId);
            return session
              ? createPortal(
                  <div
                    className="session-menu"
                    role="menu"
                    aria-label={`${session.title} 会话操作`}
                    style={{ top: menuAnchor.top, left: menuAnchor.left }}
                  >
                    <button type="button" role="menuitem" onClick={() => openRename(session)}>
                      <Pencil size={15} />
                      <span>重命名</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuSessionId(null);
                        setMenuAnchor(null);
                        onTogglePin?.(session.id, !session.isPinned);
                      }}
                    >
                      {session.isPinned ? <PinOff size={15} /> : <Pin size={15} />}
                      <span>{session.isPinned ? '取消置顶' : '置顶'}</span>
                    </button>
                    <button type="button" role="menuitem" onClick={()=>{setMenuSessionId(null);setMenuAnchor(null);setMoving(session)}}><FolderInput size={15}/>移入项目</button>
                    <div className="session-menu__separator" />
                    <button
                      className="session-menu__danger"
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuSessionId(null);
                        setMenuAnchor(null);
                        onDelete?.(session.id);
                      }}
                    >
                      <Trash2 size={15} />
                      <span>删除</span>
                    </button>
                  </div>,
                  document.body,
                )
              : null;
          })()
        : null}
      {moving&&<MoveDialog sid={moving.id} title={moving.title} close={()=>setMoving(undefined)}/>}
      {editingSession
        ? createPortal(
            <div
              className="rename-dialog-backdrop"
              role="presentation"
              onMouseDown={() => !savingTitle && setEditingSession(null)}
            >
              <form
                className="rename-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="rename-dialog-title"
                onSubmit={(event) => void submitRename(event)}
                onMouseDown={(event) => event.stopPropagation()}
              >
                <div className="rename-dialog__header">
                  <h2 id="rename-dialog-title">编辑会话名称</h2>
                  <button
                    className="icon-button"
                    type="button"
                    aria-label="关闭"
                    onClick={() => setEditingSession(null)}
                    disabled={savingTitle}
                  >
                    <X size={18} />
                  </button>
                </div>
                <label htmlFor="session-title-input">会话名称</label>
                <input
                  id="session-title-input"
                  autoFocus
                  maxLength={AGENT_PROTOCOL_LIMITS.sessionTitleMaxLength}
                  value={editTitle}
                  onChange={(event) => setEditTitle(event.target.value)}
                />
                <div className="rename-dialog__actions">
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => setEditingSession(null)}
                    disabled={savingTitle}
                  >
                    取消
                  </button>
                  <button
                    className="primary-button"
                    type="submit"
                    disabled={
                      savingTitle || !editTitle.trim() || editTitle.trim() === editingSession.title
                    }
                  >
                    {savingTitle ? '保存中…' : '确认'}
                  </button>
                </div>
              </form>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
