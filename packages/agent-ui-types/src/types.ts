import type {
  ImageSearchResultItem,
  MessageWidget,
  AssistantContentBlock,
  BashTerminalView,
  InterruptSnapshot,
  PendingUserInputView,
  RunContextDebug,
  SourceProvenance,
  WebFetchPassage,
} from '@harness/agent-protocol';
import type { FileRef } from '@harness/agent-protocol';
import type { ArtifactRef, ArtifactSeriesRef } from '@harness/agent-protocol';
import type { PlanSnapshot } from '@harness/agent-protocol';
import type { ReactNode } from 'react';

export type ServiceState = 'checking' | 'ready' | 'unavailable';
export type PreviewState =
  | 'empty'
  | 'direct-answer'
  | 'tool-running'
  | 'tool-running-open'
  | 'plan-running'
  | 'plan-completed'
  | 'reasoning'
  | 'artifacts'
  | 'attachments'
  | 'context-compacted'
  | 'sources'
  | 'final-report'
  | 'waiting'
  | 'steer-accepted'
  | 'steer-pending'
  | 'follow-up-pending'
  | 'queued'
  | 'pause-requested'
  | 'paused'
  | 'resuming'
  | 'clarification'
  | 'tool-approval'
  | 'final-answer'
  | 'cancel-requested'
  | 'cancelling'
  | 'cancelled'
  | 'limited-report'
  | 'failed'
  | 'fetch-running'
  | 'fetch-candidate'
  | 'fetch-failed';
/** 工作台视图 */
export type WorkspaceView = 'tool_results' | 'deliverables';
export type ActivityStatus =
  | 'queued'
  | 'final_answer'
  | 'running'
  | 'completed'
  | 'waiting'
  | 'pause_requested'
  | 'paused'
  | 'resuming'
  | 'waiting_for_user'
  | 'cancelling'
  | 'cancelled'
  | 'failed';
export type ToolCallStatus =
  'pending' | 'running' | 'waiting' | 'cancelling' | 'completed' | 'failed' | 'cancelled';

export type WorkbenchFocusTarget =
  | { kind: 'activity'; runId: string; stepId?: string }
  | {
      kind: 'tool_call';
      marketPoint?: { code: string; date: string };
      runId: string;
      stepId: string;
      toolCallId: string;
    }
  | { kind: 'artifact'; runId: string; artifactId: string }
  | { kind: 'source'; runId: string; sourceId: string }
  | { kind: 'report'; runId: string };

export type ConversationItem =
  | {
      id: string;
      kind: 'user';
      content: string;
      skillNames?: string[];
      time?: string;
      createdAt?: string;
      pendingInputId?: string;
      pendingState?: 'steer_pending' | 'steer_applied' | 'follow_up_pending';
      attachments?: FileRef[];
    }
  | {
      id: string;
      kind: 'assistant';
      runId?: string;
      blocks: AssistantContentBlock[];
      pending?: boolean;
      deliveryStatus?: 'streaming' | 'completed' | 'failed' | 'cancelled';
      error?: { code: string; detail: string };
      time?: string;
      createdAt?: string;
      workbench?: WorkbenchState;
      feedback?: {
        rating: 'up' | 'down';
        reasons?: string[];
        comment?: string;
        updatedAt?: string;
      };
    };

export type ToolCallView = {
  imageResults?: ImageSearchResultItem[];
  isExternal?: boolean;
  toolCallId: string;
  runId: string;
  stepId: string;
  toolName: string;
  title: string;
  detail: string;
  status: ToolCallStatus;
  startedAt?: string;
  durationMs?: number;
  elapsed: string;
  inputSummary: string;
  outputSummary?: string;
  widgets?: MessageWidget[];
  market?: unknown;
  /** MCP / external_tool 完成后的 Host 侧结果预览（协议 outputPreview / SSE result.preview） */
  outputPreview?: string;
  outputPreviewTruncated?: boolean;
  outputRef?: string;
  outputBytes?: number;
  resultCount?: number;
  sourceCount?: number;
  terminal?: BashTerminalView;
  /** create_file / create_report 等工具完成后关联的 Artifact，用于实时跟随内联预览。 */
  artifactId?: string;
  previewArtifactId?: string;
};

export type SourceView = {
  id: string;
  title: string;
  domain: string;
  url: string;
  excerpt: string;
  time: string;
  provider?: string;
  kind?: 'clue' | 'fetched';
  used?: boolean;
  author?: string;
  publishedAt?: string;
  contentType?: string;
  cacheStatus?: 'hit' | 'miss';
  truncated?: boolean;
  passages?: WebFetchPassage[];
  provenance?: SourceProvenance;
  requestedUrl?: string;
  normalizedUrl?: string;
  contentHash?: string;
  toolCallIds?: string[];
};

export type ReportView = { title: string; updated: string; content: ReactNode };

export type WorkbenchState = {
  runId: string;
  title: string;
  subtitle: string;
  activeView: WorkspaceView;
  activityStatus?: ActivityStatus;
  controlPhase?: 'tool_loop' | 'final_answer' | 'terminal';
  activeInterrupt?: InterruptSnapshot;
  executions: ToolCallView[];
  focusTarget?: WorkbenchFocusTarget;
  followMode: 'auto' | 'pinned';
  sources: SourceView[];
  // 服务端下发的最新计划；前端不从文本或工具活动推断此字段。
  plan?: PlanSnapshot;
  report?: ReportView;
  artifacts?: ArtifactRef[];
  artifactSeries?: ArtifactSeriesRef[];
  open: boolean;
};

export type AgentUiState = {
  label: string;
  subtitle: string;
  conversation: ConversationItem[];
  workbench?: WorkbenchState;
  autoOpenSuppressedRunIds?: string[];
  activeRunId?: string;
  activeInterrupt?: InterruptSnapshot;
  context?: RunContextDebug;
  pendingInputs?: PendingUserInputView[];
  previewSubmitting?: boolean;
  revisionContext?: {
    seriesId: string;
    baseArtifactId: string;
    expectedCurrentArtifactId: string;
  };
};
