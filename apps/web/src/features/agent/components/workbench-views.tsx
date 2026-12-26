import { useLandingLandscapePreference } from '../model/landing-landscape-preference';
import { fileToolResult } from './file-tool-result';
import type { SpaceScope, SpaceState } from '../model/workbench-interaction';
import { assignment, projectTown } from './town/projection';
import { createMotion } from './town/motion';
import Town from './town/town';
import { runOutputs } from '../model/workbench-selection';
import {
  formatToolSourceMeta,
  parseStrictJsonPreview,
  parseWebFetchOutcomes,
  projectWorkspaceDesk,
  resolveToolDetailDisplay,
  sourcesForTool,
} from '../model/workspace-projection';
import {
  DeskDeliverableCard,
  DeskSearchHitList,
  GlobalDeskView,
  ImageSearchResults,
  ResidentDeskView,
  TOOL_STATUS_COPY,
  WebFetchFailureList,
  WebFetchSourceCard,
} from './workspace-desk';
import { WorkspaceLogView, type LogFilter } from './workspace-log-view';
import {
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  Download,
  Ellipsis,
  Eye,
  FileCode2,
  FileText,
  Globe,
  Image as ImageIcon,
  Map as MapIcon,
  List,
  PanelRight,
  Pencil,
  Presentation,
  Share2,
  Table2,
} from 'lucide-react';
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  DeliverableMarkdownPanel,
  DeliverablePreviewSkeleton,
  HtmlPreviewPanel,
  isArtifactImagePreview,
  isHtmlFilePreview,
  isNormalizedDocumentPreview,
  NORMALIZED_DOCUMENT_FILE_KINDS,
} from './deliverable-document-preview';
import { useConfirm } from '../../../components/ui/confirm-provider';

const LazyMarketPoint = lazy(() => import('../slots/market/market-point'));
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../../components/ui/dropdown-menu';
import { JsonViewer } from '../../../components/ui/json-viewer';

import type {
  ReportView,
  SourceView,
  ToolCallView,
  WorkbenchFocusTarget,
  WorkbenchState,
  WorkspaceView,
} from '../model/types';
import type { ArtifactRef } from '@harness/agent-protocol';
import { BashTerminalPanel } from '../elements/bash-terminal-panel';
import { ArtifactShareDialog } from './artifact-share-dialog';
import {
  downloadArtifact,
  exportArtifactPptx,
  getArtifactPreview,
  getArtifactPreviewUrl,
  loadArtifactPreviewImageObjectUrl,
} from '../../../api/client';
import { toast } from '../../../components/ui/toast';
import { AGENT_UI_COPY } from '../config/ui.constants';

const WORKBENCH_TABS: Array<{ id: WorkspaceView; label: string }> = [
  { id: 'tool_results', label: AGENT_UI_COPY.workbenchTabLabels.toolResults },
  { id: 'deliverables', label: AGENT_UI_COPY.workbenchTabLabels.deliverables },
];

const WORKBENCH_TAB_PANEL_ID: Record<WorkspaceView, string> = {
  tool_results: 'workbench-panel-tool-results',
  deliverables: 'workbench-panel-deliverables',
};

const WORKBENCH_VIEW_ARIA_LABEL: Record<WorkspaceView, string> = {
  tool_results: AGENT_UI_COPY.workbenchTabLabels.toolResults,
  deliverables: AGENT_UI_COPY.workbenchTabLabels.deliverables,
};

export function workbenchAsideAriaLabel(
  state: Pick<WorkbenchState, 'activeView' | 'title'>,
): string {
  const viewLabel = WORKBENCH_VIEW_ARIA_LABEL[state.activeView];
  return state.title ? `${viewLabel} · ${state.title}` : viewLabel;
}

export function workbenchTablistAriaLabel(
  tabs: Array<{ id: WorkspaceView; label: string }>,
): string {
  return tabs.map((tab) => tab.label).join('、');
}

type DeskSubview =
  | null
  | { kind: 'log'; filter: LogFilter; returnScope?: SpaceScope }
  | { kind: 'detail'; toolCallId: string; returnToLog?: LogFilter; returnScope?: SpaceScope };

type WorkbenchShellProps = {
  offsets?: Map<string, number>;
  onScope?: (scope: SpaceScope) => void;
  resumeText?: string;
  state: SpaceState;
  onClose: () => void;
  onViewChange: (view: WorkspaceView) => void;
  onExecutionSelect: (tool: ToolCallView) => void;
  onReturnToDesk?: () => void;
  onResumeAutoFollow?: () => void;
  onReviseArtifact?: (artifact: ArtifactRef) => void;
  onRestoreArtifact?: (artifact: ArtifactRef) => void;
  onSelectArtifact?: (id: string) => void;
  thisRunOnly?: boolean;
  onArtifactDetailClose?: () => void;
  onDownloadAll?: (selection?: { runId: string; ids: string[] }) => void;
};

/** 输入框等 App 层 state 变化时不应带动整块 Workbench 重绘（尤其预览 Markdown）。 */
function workbenchShellPropsAreEqual(
  prev: WorkbenchShellProps,
  next: WorkbenchShellProps,
): boolean {
  if (prev.resumeText !== next.resumeText || prev.thisRunOnly !== next.thisRunOnly) return false;
  if (prev.state === next.state) return true;
  const a = prev.state;
  const b = next.state;
  return (
    a.scope === b.scope &&
    a.open === b.open &&
    a.activeView === b.activeView &&
    a.runId === b.runId &&
    a.title === b.title &&
    a.subtitle === b.subtitle &&
    a.activityStatus === b.activityStatus &&
    a.controlPhase === b.controlPhase &&
    a.executions === b.executions &&
    a.sources === b.sources &&
    a.artifacts === b.artifacts &&
    a.artifactSeries === b.artifactSeries &&
    a.focusTarget === b.focusTarget &&
    a.report === b.report &&
    a.followMode === b.followMode &&
    a.plan === b.plan &&
    a.activeInterrupt === b.activeInterrupt
  );
}

export const WorkbenchShell = memo(function WorkbenchShell({
  state,
  onClose,
  onViewChange,
  onExecutionSelect,
  offsets,
  onScope,
  resumeText,
  onReturnToDesk,
  onResumeAutoFollow,
  onReviseArtifact,
  onRestoreArtifact,
  onSelectArtifact,
  thisRunOnly,
  onArtifactDetailClose,
  onDownloadAll,
}: WorkbenchShellProps) {
  const { preference: { showTown }, updatePreference } = useLandingLandscapePreference();
  const snapshot = useMemo(() => projectTown(state), [state]);
  const [motionEntry, setMotionEntry] = useState(() => ({
    runId: state.runId,
    step: createMotion(snapshot),
  }));
  let motion = motionEntry.step;
  if (motionEntry.runId !== state.runId) {
    motion = createMotion(snapshot);
    setMotionEntry({ runId: state.runId, step: motion });
  }
  const desk = useMemo(() => projectWorkspaceDesk(state), [state]);
  const workspace = state.activeView === 'tool_results';
  const resident = state.scope;
  const pinned = state.followMode === 'pinned';

  const [subview, setSubview] = useState<DeskSubview>(() =>
    state.followMode === 'pinned' && !state.scope && state.focusTarget?.kind === 'tool_call'
      ? { kind: 'detail', toolCallId: state.focusTarget.toolCallId }
      : null,
  );
  const detailTool =
    subview?.kind === 'detail'
      ? (desk.runExecutions.find((t) => t.toolCallId === subview.toolCallId) ??
        state.executions.find((t) => t.toolCallId === subview.toolCallId))
      : undefined;
  const selected =
    subview?.kind === 'detail' && detailTool
      ? assignment(detailTool)[0]
      : subview?.kind === 'log'
        ? typeof subview.filter === 'number'
          ? subview.filter
          : undefined
        : resident?.id;
  const internalSelectRef = useRef<string | null>(null);
  const previousTown = useRef(showTown);
  const previousRun = useRef<string | undefined>(undefined);
  const intent = useRef(false);
  const viewport = useRef<HTMLDivElement>(null);

  // Sync subview with external focus jumps (e.g. clicking a tool in the left conversation) and run/follow resets.
  const externalToolFocusId =
    state.followMode === 'pinned' && !state.scope && state.focusTarget?.kind === 'tool_call'
      ? state.focusTarget.toolCallId
      : undefined;

  useEffect(() => {
    if (state.followMode === 'auto') {
      setSubview((prev) => (prev?.kind === 'detail' ? null : prev));
      return;
    }
    if (state.focusTarget?.kind === 'source') {
      internalSelectRef.current = null;
      setSubview(null);
      return;
    }
    if (!externalToolFocusId) return;
    if (internalSelectRef.current === externalToolFocusId) {
      internalSelectRef.current = null;
      return;
    }
    setSubview({ kind: 'detail', toolCallId: externalToolFocusId });
  }, [externalToolFocusId, state.focusTarget, state.followMode]);

  useEffect(() => {
    setSubview(
      state.followMode === 'pinned' && !state.scope && state.focusTarget?.kind === 'tool_call'
        ? { kind: 'detail', toolCallId: state.focusTarget.toolCallId }
        : null,
    );
  }, [state.runId]);

  const readingId =
    state.activeView === 'deliverables'
      ? state.focusTarget?.kind === 'artifact'
        ? state.focusTarget.artifactId
        : 'list'
      : subview?.kind === 'detail'
        ? subview.toolCallId
        : subview?.kind === 'log'
          ? 'log'
          : 'desk';
  const scrollKey = JSON.stringify([
    state.runId,
    state.activeView,
    state.scope?.kind,
    state.scope?.id,
    readingId,
  ]);
  useLayoutEffect(() => {
    intent.current = false;
    const panel = viewport.current;
    const townChanged = previousTown.current !== showTown;
    previousTown.current = showTown;
    const sameRun = previousRun.current === state.runId;
    previousRun.current = state.open && workspace ? state.runId : undefined;
    if (!panel || !state.open) return;
    if (workspace && sameRun) {
      // Keep any visible part of the map. Only rewind the lower content area.
      const map = panel.querySelector<HTMLElement>('.town-top');
      panel.scrollTop = map && !townChanged ? Math.min(panel.scrollTop, map.offsetHeight) : 0;
      return;
    }
    const top = offsets?.get(scrollKey) ?? 0;
    panel.scrollTop = top;
    if (!top || !offsets) return;
    // Normalized file previews load asynchronously inside their own scroll container.
    const restore = () => {
      const child = panel.querySelector<HTMLElement>(
        '.deliverables-preview-panel--markdown,.deliverables-preview-panel--text,.deliverable-preview-markdown-body',
      );
      if (child) child.scrollTop = top;
      return Boolean(child);
    };
    if (state.activeView !== 'deliverables' || restore()) return;
    const observer = new MutationObserver(() => {
      if (restore()) observer.disconnect();
    });
    observer.observe(panel, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [scrollKey, offsets, state.open, state.activeView, state.runId, workspace, showTown]);

  const tabListId = useId();
  const visibleTabs = WORKBENCH_TABS;
  const selectScope = (scope: SpaceScope) => {
    if (!subview && resident?.id === scope.id) return;
    internalSelectRef.current = null;
    setSubview(null);
    onScope?.(scope);
  };
  const selectAll = () => {
    internalSelectRef.current = null;
    setSubview(null);
    if (resident || pinned) (onReturnToDesk ?? onResumeAutoFollow)?.();
  };
  const openDetailFromDesk = (tool: ToolCallView, returnToLog?: LogFilter) => {
    const returnScope = subview?.kind === 'log' ? subview.returnScope : resident;
    internalSelectRef.current = externalToolFocusId === tool.toolCallId ? null : tool.toolCallId;
    onExecutionSelect(tool);
    setSubview({ kind: 'detail', toolCallId: tool.toolCallId, returnToLog, returnScope });
  };
  const openLogFromDesk = (filter: LogFilter = 'all') => {
    setSubview({ kind: 'log', filter, returnScope: resident });
  };
  const handleBackFromDetail = (returnToLog?: LogFilter, returnScope?: SpaceScope) => {
    internalSelectRef.current = null;
    if (returnToLog !== undefined) {
      setSubview({ kind: 'log', filter: returnToLog, returnScope });
      return;
    }
    setSubview(null);
    if (returnScope) {
      onScope?.(returnScope);
      return;
    }
    if (state.followMode === 'pinned' && !state.scope) {
      (onReturnToDesk ?? onResumeAutoFollow)?.();
    }
  };

  const showResumeFloat = workspace ? pinned : Boolean(resumeText);
  const resumeButtonLabel = workspace
    ? resumeText?.startsWith('回到最新')
      ? resumeText
      : '回到最新'
    : (resumeText ?? '回到最新');
  return (
    <aside
      className={`resource-workspace flex h-full min-h-0 min-w-0 flex-col text-text-primary ${state.open ? 'is-open' : ''}`}
      aria-label={workbenchAsideAriaLabel(state)}
      aria-hidden={!state.open}
      inert={!state.open}
    >
      {state.open ? (
        <>
          <header className="workbench-chrome workbench-chrome--minimal">
            <WorkbenchTabList
              tabListId={tabListId}
              tabs={visibleTabs}
              activeView={state.activeView}
              tablistAriaLabel={workbenchTablistAriaLabel(visibleTabs)}
              onViewChange={onViewChange}
            />
            {workspace && (
              <button
                type="button"
                className="workbench-open-button workbench-town-toggle"
                aria-label={showTown ? '隐藏像素小镇' : '显示像素小镇'}
                title={showTown ? '隐藏像素小镇' : '显示像素小镇'}
                onClick={() => updatePreference({ showTown: !showTown })}
              >
                {showTown ? <List size={18} aria-hidden /> : <MapIcon size={18} aria-hidden />}
              </button>
            )}
            <button
              className="workbench-open-button workbench-chrome__close"
              type="button"
              aria-label="收起工作区"
              title="收起工作区"
              onClick={onClose}
            >
              <PanelRight size={20} strokeWidth={2} aria-hidden="true" />
              <span className="workbench-open-button__label">
                {AGENT_UI_COPY.openWorkbenchLabel}
              </span>
            </button>
          </header>
          <div className="workspace-content workbench-stage flex min-h-0 flex-1 flex-col overflow-hidden">
            <div
              ref={viewport}
              key={state.activeView}
              onWheelCapture={() => {
                intent.current = true;
              }}
              onPointerDownCapture={() => {
                intent.current = true;
              }}
              onKeyDownCapture={(e) => {
                intent.current = [
                  'PageUp',
                  'PageDown',
                  'ArrowUp',
                  'ArrowDown',
                  'Home',
                  'End',
                  ' ',
                ].includes(e.key);
              }}
              onScrollCapture={(e) => {
                const el = e.target as HTMLElement;
                if (
                  offsets &&
                  (el === e.currentTarget ||
                    el.matches(
                      '.deliverables-preview-panel--markdown,.deliverables-preview-panel--text,.deliverable-preview-markdown-body',
                    ))
                ) {
                  offsets.set(scrollKey, el.scrollTop);
                  if (offsets.size > 100) offsets.delete(offsets.keys().next().value!);
                }
                if (!intent.current || workspace) return;
                if (el.scrollHeight <= el.clientHeight) return;
                intent.current = false;
                if (state.activeView === 'deliverables' && state.focusTarget?.kind === 'artifact')
                  onSelectArtifact?.(state.focusTarget.artifactId);
              }}
              className="workbench-tabpanel workbench-tabpanel--animated min-h-0 flex-1 overflow-y-auto"
              role="tabpanel"
              id={WORKBENCH_TAB_PANEL_ID[state.activeView]}
              aria-labelledby={`workbench-tab-${state.activeView}`}
            >
              {workspace ? (
                <Town
                  key={state.runId}
                  showTown={showTown}
                  snapshot={snapshot}
                  motion={motion}
                  selected={selected}
                  onScope={selectScope}
                  onSelectAll={selectAll}
                  totalCount={desk.runExecutions.length}
                >
                  {subview?.kind === 'detail' && detailTool ? (
                    <ToolDetailView
                      key={detailTool.toolCallId}
                      tool={detailTool}
                      sources={state.sources}
                      artifacts={state.artifacts}
                      target={state.focusTarget}
                      onBack={() => handleBackFromDetail(subview.returnToLog, subview.returnScope)}
                      backLabel={subview.returnToLog !== undefined ? '返回执行记录' : '返回工作桌'}
                      onSelectArtifact={onSelectArtifact}
                    />
                  ) : subview?.kind === 'log' ? (
                    <WorkspaceLogView
                      projection={desk}
                      initialFilter={subview.filter}
                      onBack={() => {
                        const returnScope = subview.returnScope;
                        internalSelectRef.current = null;
                        setSubview(null);
                        if (returnScope) {
                          if (resident?.id !== returnScope.id) onScope?.(returnScope);
                        } else if (
                          state.followMode === 'pinned' &&
                          !resident &&
                          state.focusTarget?.kind === 'tool_call'
                        ) {
                          (onReturnToDesk ?? onResumeAutoFollow)?.();
                        }
                      }}
                      onSelectTool={(tool, activeFilter) => openDetailFromDesk(tool, activeFilter)}
                      onFilterChange={(filter) =>
                        setSubview((prev) =>
                          prev?.kind === 'log' ? { ...prev, filter } : { kind: 'log', filter },
                        )
                      }
                    />
                  ) : resident ? (
                    <ResidentDeskView
                      key={`resident-${resident.id}`}
                      residentId={resident.id}
                      projection={desk}
                      sources={state.sources}
                      focusTarget={state.focusTarget}
                      onSelectArtifact={onSelectArtifact}
                      onDownloadAll={onDownloadAll && (() => onDownloadAll({
                        runId: state.runId,
                        ids: desk.files.map((file) => file.artifactId),
                      }))}
                      onSelectTool={(tool) => openDetailFromDesk(tool)}
                      onOpenLog={openLogFromDesk}
                    />
                  ) : (
                    <GlobalDeskView
                      projection={desk}
                      sources={state.sources}
                      focusTarget={state.focusTarget}
                      onSelectArtifact={onSelectArtifact}
                      onSelectTool={(tool) => openDetailFromDesk(tool)}
                      onOpenLog={openLogFromDesk}
                      renderFallbackTool={(tool) => (
                        <ToolDetailView
                          key={tool.toolCallId}
                          tool={tool}
                          sources={state.sources}
                          artifacts={state.artifacts}
                          target={state.focusTarget}
                          onSelectArtifact={onSelectArtifact}
                        />
                      )}
                    />
                  )}
                </Town>
              ) : (
                <DeliverablesView
                  state={state}
                  onRevise={onReviseArtifact}
                  onRestore={onRestoreArtifact}
                  onSelectArtifact={onSelectArtifact}
                  thisRunOnly={thisRunOnly}
                  onDetailClose={onArtifactDetailClose}
                  onDownloadAll={onDownloadAll && (() => onDownloadAll())}
                />
              )}
            </div>
            {showResumeFloat ? (
              <div
                className={
                  workspace
                    ? 'workbench-follow-resume-float workbench-follow-resume-float--bottom'
                    : 'workbench-follow-resume-float'
                }
              >
                <button
                  type="button"
                  className="workbench-follow-resume-fab"
                  onClick={() => {
                    setSubview(null);
                    onResumeAutoFollow?.();
                  }}
                >
                  {resumeButtonLabel}
                </button>
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </aside>
  );
}, workbenchShellPropsAreEqual);

function WorkbenchTabList({
  tabListId,
  tabs,
  activeView,
  tablistAriaLabel,
  onViewChange,
}: {
  tabListId: string;
  tabs: Array<{ id: WorkspaceView; label: string }>;
  activeView: WorkspaceView;
  tablistAriaLabel: string;
  onViewChange: (view: WorkspaceView) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const [indicator, setIndicator] = useState({ left: 0, width: 0 });

  const syncIndicator = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const activeTab = list.querySelector<HTMLElement>(`#workbench-tab-${activeView}`);
    if (!activeTab) return;
    setIndicator({ left: activeTab.offsetLeft, width: activeTab.offsetWidth });
  }, [activeView]);

  useLayoutEffect(() => {
    syncIndicator();
  }, [syncIndicator, tabs.length]);

  useEffect(() => {
    const list = listRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return;
    let frame: number | null = null;
    const observer = new ResizeObserver(() => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        syncIndicator();
      });
    });
    observer.observe(list);
    return () => {
      observer.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [syncIndicator]);

  return (
    <div
      ref={listRef}
      className="workspace-tabs workspace-tabs--workbench workbench-chrome__tabs"
      role="tablist"
      id={tabListId}
      aria-label={tablistAriaLabel}
    >
      {tabs.map(({ id, label }, index) => {
        const tabId = `workbench-tab-${id}`;
        return (
          <button
            className={`workspace-tab ${activeView === id ? 'is-active' : ''}`}
            key={id}
            id={tabId}
            type="button"
            role="tab"
            aria-selected={activeView === id}
            aria-controls={WORKBENCH_TAB_PANEL_ID[id]}
            tabIndex={activeView === id ? 0 : -1}
            onClick={() => onViewChange(id)}
            onKeyDown={(event) => {
              let nextIndex: number | null = null;
              if (event.key === 'ArrowRight') {
                nextIndex = (index + 1) % tabs.length;
              } else if (event.key === 'ArrowLeft') {
                nextIndex = (index - 1 + tabs.length) % tabs.length;
              } else if (event.key === 'Home') {
                nextIndex = 0;
              } else if (event.key === 'End') {
                nextIndex = tabs.length - 1;
              }
              if (nextIndex === null) return;
              event.preventDefault();
              const nextTab = tabs[nextIndex];
              if (!nextTab) return;
              onViewChange(nextTab.id);
              listRef.current
                ?.querySelector<HTMLButtonElement>(`#workbench-tab-${nextTab.id}`)
                ?.focus();
            }}
          >
            {label}
          </button>
        );
      })}
      <span
        className="workspace-tabs__indicator"
        aria-hidden="true"
        style={{
          width: indicator.width,
          transform: `translateX(${indicator.left}px)`,
        }}
      />
    </div>
  );
}

function ToolDetailView({
  tool,
  sources,
  artifacts,
  target,
  onBack,
  backLabel = '返回工作桌',
  onSelectArtifact,
}: {
  tool: ToolCallView;
  sources: SourceView[];
  artifacts?: ArtifactRef[];
  target?: WorkbenchFocusTarget;
  onBack?: () => void;
  backLabel?: string;
  onSelectArtifact?: (id: string) => void;
}) {
  const toolSources = useMemo(() => sourcesForTool(tool, sources), [tool, sources]);
  const failedItems = useMemo(
    () =>
      tool.toolName === 'web_fetch'
        ? parseWebFetchOutcomes(tool.outputPreview).filter((item) => item.status !== 'succeeded')
        : [],
    [tool.outputPreview, tool.toolName],
  );
  const parsedJson = useMemo(
    () => parseStrictJsonPreview(tool.outputPreview),
    [tool.outputPreview],
  );
  const linkedArtifact = useMemo(
    () =>
      tool.artifactId
        ? artifacts?.find(
            (item) => item.artifactId === tool.artifactId && item.status !== 'deleted',
          )
        : undefined,
    [artifacts, tool.artifactId],
  );

  const { preference: { showTown } } = useLandingLandscapePreference();
  const statusLabel = TOOL_STATUS_COPY[tool.status] ?? tool.status;
  const isInFlight =
    tool.status === 'running' || tool.status === 'pending' || tool.status === 'waiting';
  const showMarket =
    target?.kind === 'tool_call' &&
    target.toolCallId === tool.toolCallId &&
    Boolean(target.marketPoint);
  const display = useMemo(
    () =>
      resolveToolDetailDisplay(tool, {
        parsedJson,
        hasLinkedArtifact: Boolean(linkedArtifact),
        hasMarket: showMarket,
      }),
    [tool, parsedJson, linkedArtifact, showMarket],
  );

  const fileResult = fileToolResult(tool.toolName, parsedJson);
  let body: ReactNode = null;
  if (fileResult) {
    body = fileResult;
  } else if (tool.toolName === 'bash' && tool.terminal) {
    body = (
      <>
        {linkedArtifact && (
          <DeskDeliverableCard artifact={linkedArtifact} onSelectArtifact={onSelectArtifact} />
        )}
        <BashTerminalPanel
          key={tool.toolCallId}
          terminal={tool.terminal}
          status={tool.status}
          contextLabel={tool.runId.slice(0, 8)}
        />
      </>
    );
  } else if (tool.toolName === 'web_fetch' && (toolSources.length > 0 || failedItems.length > 0)) {
    body = (
      <div className="web-fetch-view">
        {toolSources.length > 0 ? (
          <div className="web-fetch-view__list">
            {toolSources.map((source) => (
              <WebFetchSourceCard key={source.id} source={source} />
            ))}
          </div>
        ) : null}
        <WebFetchFailureList items={failedItems} />
      </div>
    );
  } else if (tool.toolName === 'image_search') {
    body = <ImageSearchResults tool={tool} />;
  } else if (tool.toolName === 'web_search' && tool.status === 'completed') {
    body =
      toolSources.length > 0 ? (
        <div className="desk-surface-list tool-detail-hit-card">
          <DeskSearchHitList sources={toolSources} />
        </div>
      ) : (
        <div className="desk-empty">
          {tool.resultCount ? '该记录未保存网页预览' : '未匹配到搜索结果'}
        </div>
      );
  } else {
    body = (
      <div className="tool-detail-body">
        {showMarket ? (
          <Suspense fallback={null}>
            <LazyMarketPoint tool={tool} target={target} />
          </Suspense>
        ) : null}
        {linkedArtifact ? (
          <div className="desk-surface-list">
            <DeskDeliverableCard artifact={linkedArtifact} onSelectArtifact={onSelectArtifact} />
          </div>
        ) : null}
        {display.summaryText ? (
          <p className={`tool-detail-summary ${tool.status === 'failed' ? 'is-error' : ''}`}>
            {display.summaryText}
          </p>
        ) : null}
        {parsedJson ? (
          <div className="mcp-tool-result-json">
            <JsonViewer
              value={parsedJson}
              label="工具返回"
              copyAriaLabel="复制工具返回 JSON"
              regionAriaLabel="工具返回 JSON"
            />
          </div>
        ) : display.plainPreviewText ? (
          display.isMultilinePreview ? (
            <pre className="execution-detail__output-pre">{display.plainPreviewText}</pre>
          ) : (
            <div className="tool-detail-text-card">{display.plainPreviewText}</div>
          )
        ) : null}
      </div>
    );
  }

  const hasFooterSection = Boolean(display.showInputDisclosure);
  const showStatusPill = tool.status !== 'completed';
  const metaParts = [formatToolSourceMeta(tool, showTown)];
  if (tool.toolName === 'web_search' && toolSources.length > 0) {
    metaParts.push(`${toolSources.length} 条结果`);
  }
  if (tool.elapsed && !(isInFlight && tool.elapsed === '进行中')) {
    metaParts.push(tool.elapsed);
  }
  if (tool.outputBytes !== undefined) {
    metaParts.push(`${tool.outputBytes.toLocaleString('zh-CN')} 字节`);
  }

  return (
    <div className="desk-view tool-detail-view" tabIndex={-1}>
      {onBack ? (
        <div className="desk-subview-header">
          <button type="button" className="desk-back-btn" onClick={onBack}>
            <ChevronLeft size={16} aria-hidden="true" />
            <span>{backLabel}</span>
          </button>
          {showStatusPill ? (
            <span className={`execution-status execution-status--${tool.status}`}>
              {statusLabel}
            </span>
          ) : null}
        </div>
      ) : null}

      <header className="tool-detail-header">
        <div className="tool-detail-header__main">
          <h3 className="tool-detail-header__title">{tool.title || tool.toolName}</h3>
          <div className="tool-detail-meta">{metaParts.join(' · ')}</div>
          {tool.toolName === 'web_fetch' && tool.outputSummary ? (
            <p className="tool-detail-header__summary">{tool.outputSummary}</p>
          ) : null}
        </div>
        {!onBack && showStatusPill ? (
          <span className={`execution-status execution-status--${tool.status}`}>{statusLabel}</span>
        ) : null}
      </header>

      {body}

      {hasFooterSection ? (
        <div className="tool-detail-footer">
          {display.showInputDisclosure ? (
            <details className="tool-raw-disclosure">
              <summary>查看调用参数</summary>
              <div className="tool-raw-disclosure__body">
                <div className="tool-raw-disclosure__input">
                  <p>{tool.inputSummary}</p>
                </div>
              </div>
            </details>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const artifactOperationCopy = {
  create: '创建',
  revise: '修改',
  restore: '恢复',
} as const;

function formatArtifactSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function collectDeliverableArtifacts(state: WorkbenchState): ArtifactRef[] {
  const files = new Map(
    [
      ...(state.artifacts ?? []),
      ...(state.artifactSeries?.flatMap((series) => series.versions) ?? []),
    ].map((a) => [a.artifactId, a]),
  );
  return [...files.values()].filter((a) => a.status !== 'deleted');
}

function DeliverablesPageHeader({
  leading,
  title,
  trailing,
  footer,
}: {
  leading?: ReactNode;
  title?: ReactNode;
  trailing?: ReactNode;
  footer?: ReactNode;
}) {
  if (!leading && !title && !trailing && !footer) return null;

  return (
    <header className="deliverables-page-header">
      <div
        className={`deliverables-page-header__row ${!title && !leading ? 'deliverables-page-header__row--trailing-only' : ''}`}
      >
        <div className="deliverables-page-header__leading">
          {leading}
          {title ? (
            <div className="deliverables-page-header__title-block">
              <div className="deliverables-page-header__title">{title}</div>
            </div>
          ) : null}
        </div>
        {trailing ? <div className="deliverables-page-header__trailing">{trailing}</div> : null}
      </div>
      {footer ? <div className="deliverables-page-header__footer">{footer}</div> : null}
    </header>
  );
}

function deliverablesForList(state: WorkbenchState): ArtifactRef[] {
  const current = new Map(
    state.artifactSeries?.map((series) => [series.seriesId, series.currentArtifactId]),
  );
  return collectDeliverableArtifacts(state).filter(
    (a) => !a.seriesId || !current.has(a.seriesId) || current.get(a.seriesId) === a.artifactId,
  );
}

function DeliverablesView({
  state,
  onRevise,
  onRestore,
  onSelectArtifact,
  thisRunOnly,
  onDetailClose,
  onDownloadAll,
}: {
  state: WorkbenchState;
  onRevise?: (artifact: ArtifactRef) => void;
  onRestore?: (artifact: ArtifactRef) => void;
  onSelectArtifact?: (id: string) => void;
  thisRunOnly?: boolean;
  onDetailClose?: () => void;
  onDownloadAll?: () => void;
}) {
  const allArtifacts = collectDeliverableArtifacts(state);
  const outputs = thisRunOnly ? runOutputs(state) : [];
  const listArtifacts = outputs.length ? outputs : deliverablesForList(state);
  const focusArtifactId =
    state.focusTarget?.kind === 'artifact' ? state.focusTarget.artifactId : undefined;
  const [localId, setLocalId] = useState<string | null>(focusArtifactId ?? null);
  const detailArtifactId = onSelectArtifact ? (focusArtifactId ?? null) : localId;
  function setDetailArtifactId(id: string | null) {
    if (id && onSelectArtifact) onSelectArtifact(id);
    else setLocalId(id);
  }

  const detailArtifact =
    detailArtifactId !== null
      ? (allArtifacts.find((item) => item.artifactId === detailArtifactId) ??
        listArtifacts.find((item) => item.artifactId === detailArtifactId))
      : undefined;

  const seriesVersions =
    detailArtifact?.seriesId != null
      ? allArtifacts.filter((item) => item.seriesId === detailArtifact.seriesId)
      : [];

  if (state.report && !allArtifacts.length) {
    return <ReportView report={state.report} sources={state.sources} />;
  }

  if (!allArtifacts.length) {
    return (
      <div className="deliverables-empty deliverables-empty--centered m-4">
        <strong>暂无文件</strong>
        <span>助手生成的报告、网页或可下载文件会出现在这里。</span>
      </div>
    );
  }

  if (!detailArtifact) {
    return (
      <div className="deliverables-view deliverables-view--list">
        {outputs.length ? (
          <div className="deliverables-list-header">
            <strong>本次生成 · {outputs.length} 个文件</strong>
            <button type="button" className="secondary-button" onClick={onDetailClose}>
              查看全部文件
            </button>
          </div>
        ) : listArtifacts.length >= 2 && onDownloadAll ? (
          <div className="deliverables-list-header">
            <span className="deliverables-list-header__count">
              共 {listArtifacts.length} 个文件
            </span>
            <button
              type="button"
              className="secondary-button deliverables-bundle-button"
              title="下载本会话全部文件"
              onClick={onDownloadAll}
            >
              <Download size={14} aria-hidden="true" />
              <span>打包下载</span>
            </button>
          </div>
        ) : null}
        <div className="deliverables-list">
          {listArtifacts.map((artifact) => (
            <ArtifactListCard
              key={artifact.artifactId}
              artifact={artifact}
              onPreview={() => setDetailArtifactId(artifact.artifactId)}
              onRevise={onRevise}
            />
          ))}
        </div>
        {state.report ? (
          <div className="deliverables-report-addon">
            <ReportView report={state.report} sources={state.sources} />
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="deliverables-view deliverables-view--detail">
      <DeliverablesPageHeader
        leading={
          <button
            type="button"
            className="deliverables-back-button"
            onClick={() => {
              setDetailArtifactId(null);
              onDetailClose?.();
            }}
          >
            <ChevronLeft size={16} aria-hidden />
            返回
          </button>
        }
        title={
          <>
            <span className="deliverables-page-header__filename">
              {detailArtifact.logicalName ?? detailArtifact.fileName}
            </span>
            {detailArtifact.versionNumber ? (
              <span className="deliverables-page-header__version">
                v{detailArtifact.versionNumber}
              </span>
            ) : null}
          </>
        }
        trailing={
          <>
            {isHtmlFilePreview(
              detailArtifact.fileKind,
              detailArtifact.mediaType,
              detailArtifact.fileName,
            ) ? (
              <ArtifactHtmlDetailActions artifact={detailArtifact} />
            ) : null}
            <ArtifactActionsMenu
              artifact={detailArtifact}
              onPreview={() => setDetailArtifactId(detailArtifact.artifactId)}
              onRevise={onRevise}
              onRestore={onRestore}
              triggerClassName="artifact-workbench-item__menu-trigger"
            />
          </>
        }
        footer={
          seriesVersions.length > 1 ? (
            <div className="deliverables-version-chips" role="group" aria-label="版本">
              {seriesVersions.map((artifact) => (
                <button
                  key={artifact.artifactId}
                  type="button"
                  aria-pressed={artifact.artifactId === detailArtifact.artifactId}
                  className={`deliverables-version-chip ${artifact.artifactId === detailArtifact.artifactId ? 'is-active' : ''}`}
                  onClick={() => setDetailArtifactId(artifact.artifactId)}
                >
                  v{artifact.versionNumber ?? 1}
                  {artifact.isCurrent ? ' · 当前' : ''}
                </button>
              ))}
            </div>
          ) : null
        }
      />
      <ArtifactPreviewBody artifact={detailArtifact} />
      {state.report ? (
        <div className="deliverables-report-addon">
          <ReportView report={state.report} sources={state.sources} />
        </div>
      ) : null}
    </div>
  );
}

function ArtifactActionsMenu({
  artifact,
  onPreview,
  onRevise,
  onRestore,
  triggerClassName = '',
}: {
  artifact: ArtifactRef;
  onPreview: () => void;
  onRevise?: (artifact: ArtifactRef) => void;
  onRestore?: (artifact: ArtifactRef) => void;
  triggerClassName?: string;
}) {
  const confirm = useConfirm();
  const canRevise = Boolean(onRevise && artifact.seriesId && artifact.versionNumber);
  const canRestore = Boolean(
    onRestore && artifact.seriesId && artifact.versionNumber && !artifact.isCurrent,
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={`icon-button artifact-card-menu-trigger ${triggerClassName}`.trim()}
          aria-label={`更多操作 ${artifact.logicalName ?? artifact.fileName}`}
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <Ellipsis size={16} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="artifact-card-menu">
        <DropdownMenuItem
          onSelect={() => {
            downloadArtifact(artifact.artifactId);
          }}
        >
          <Download size={15} />
          下载
        </DropdownMenuItem>
        {canRevise ? (
          <DropdownMenuItem
            onSelect={() => {
              onRevise?.(artifact);
            }}
          >
            <Pencil size={15} />
            基于此版本修改
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          onSelect={() => {
            onPreview();
          }}
        >
          <Eye size={15} />
          预览
        </DropdownMenuItem>
        {canRestore ? (
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              void (async () => {
                if (
                  !(await confirm({
                    title: '恢复此版本',
                    description: `确认将 v${artifact.versionNumber} 恢复为新的最新版本？`,
                    confirmLabel: '恢复',
                  }))
                ) {
                  return;
                }
                onRestore?.(artifact);
              })();
            }}
          >
            恢复此版本
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function getArtifactTypeVisual(artifact: ArtifactRef): {
  icon: typeof FileText;
  tone: 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'html' | 'image' | 'markdown' | 'code';
  label: string;
} {
  const kind = artifact.fileKind.toLowerCase();
  const ext = artifact.fileName.includes('.')
    ? artifact.fileName.slice(artifact.fileName.lastIndexOf('.') + 1).toLowerCase()
    : '';
  const key = kind === 'text' || kind === 'unknown' ? ext || kind : kind;
  if (key === 'pdf') return { icon: FileText, tone: 'pdf', label: 'PDF' };
  if (key === 'docx' || key === 'doc') return { icon: FileText, tone: 'docx', label: 'DOCX' };
  if (key === 'xlsx' || key === 'xls' || key === 'csv') {
    return { icon: Table2, tone: 'xlsx', label: key.toUpperCase() };
  }
  if (key === 'pptx' || key === 'ppt') return { icon: Presentation, tone: 'pptx', label: 'PPTX' };
  if (key === 'html' || key === 'htm') return { icon: Globe, tone: 'html', label: 'HTML' };
  if (key === 'image' || ['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(key)) {
    return { icon: ImageIcon, tone: 'image', label: 'IMG' };
  }
  if (key === 'markdown' || key === 'md') return { icon: BookOpen, tone: 'markdown', label: 'MD' };
  return { icon: FileCode2, tone: 'code', label: artifact.fileKind.toUpperCase() };
}

function ArtifactListCard({
  artifact,
  onPreview,
  onRevise,
}: {
  artifact: ArtifactRef;
  onPreview: () => void;
  onRevise?: (artifact: ArtifactRef) => void;
}) {
  const typeVisual = getArtifactTypeVisual(artifact);
  const TypeIcon = typeVisual.icon;
  return (
    <article
      className="artifact-workbench-item artifact-workbench-item--list"
      role="button"
      tabIndex={0}
      onClick={() => onPreview()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onPreview();
        }
      }}
    >
      <div className="artifact-workbench-heading">
        <div
          className={`artifact-workbench-file-icon artifact-type-badge--${typeVisual.tone}`}
          aria-hidden="true"
        >
          <TypeIcon size={18} />
        </div>
        <div className="artifact-workbench-title">
          <div className="artifact-workbench-title-row">
            <span className="artifact-workbench-filename">
              {artifact.logicalName ?? artifact.fileName}
            </span>
            {artifact.versionNumber ? (
              <span className="artifact-version">v{artifact.versionNumber}</span>
            ) : null}
            {artifact.isCurrent ? <span className="artifact-current-badge">当前版本</span> : null}
          </div>
          <p className="artifact-workbench-meta artifact-workbench-meta--compact">
            <span className="artifact-workbench-operation">
              {artifactOperationCopy[artifact.operation ?? 'create']}
            </span>
            <span className={`artifact-kind-pill artifact-type-badge--${typeVisual.tone}`}>
              {typeVisual.label}
            </span>
            <span>{formatArtifactSize(artifact.size)}</span>
            <span>{new Date(artifact.createdAt).toLocaleString('zh-CN')}</span>
          </p>
        </div>
        <ArtifactActionsMenu artifact={artifact} onPreview={onPreview} onRevise={onRevise} />
      </div>
    </article>
  );
}

/** 工具事件会换掉 Artifact 对象引用，但同一份预览的展示字段不变。 */
function sameArtifactPreview(prev: ArtifactRef, next: ArtifactRef): boolean {
  return (
    prev.artifactId === next.artifactId &&
    prev.fileKind === next.fileKind &&
    prev.mediaType === next.mediaType &&
    prev.fileName === next.fileName &&
    prev.logicalName === next.logicalName
  );
}

const ArtifactPreviewBody = memo(
  function ArtifactPreviewBody({ artifact }: { artifact: ArtifactRef }) {
    const previewUrl = getArtifactPreviewUrl(artifact.artifactId);
    const isHtml = isHtmlFilePreview(artifact.fileKind, artifact.mediaType, artifact.fileName);
    const isImage = isArtifactImagePreview(
      artifact.fileKind,
      artifact.mediaType,
      artifact.fileName,
    );
    const isInlineText =
      artifact.fileKind === 'markdown' ||
      artifact.fileKind === 'text' ||
      artifact.fileKind === 'json' ||
      artifact.fileKind === 'csv' ||
      (artifact.mediaType?.startsWith('text/') ?? false);
    const isNormalizedDocument = isNormalizedDocumentPreview(artifact.fileKind, artifact.fileName);

    return (
      <section
        className="artifact-workbench-preview artifact-workbench-preview--detail"
        aria-label={`${artifact.logicalName ?? artifact.fileName} 预览`}
      >
        {isHtml ? (
          <ArtifactHtmlPreview artifact={artifact} previewUrl={previewUrl} />
        ) : isImage ? (
          <ArtifactImagePreview artifact={artifact} previewUrl={previewUrl} />
        ) : isInlineText || isNormalizedDocument ? (
          <ArtifactTextPreview
            artifactId={artifact.artifactId}
            fileKind={artifact.fileKind}
            fileName={artifact.fileName}
          />
        ) : (
          <ArtifactFallbackPreview artifact={artifact} previewUrl={previewUrl} />
        )}
      </section>
    );
  },
  (prev, next) => sameArtifactPreview(prev.artifact, next.artifact),
);

const ArtifactTextPreview = memo(function ArtifactTextPreview({
  artifactId,
  fileKind,
  fileName,
}: {
  artifactId: string;
  fileKind: string;
  fileName: string;
}) {
  const [retry, setRetry] = useState(0);
  const [state, setState] = useState<
    | { status: 'loading' }
    | { status: 'ready'; content: string }
    | { status: 'error'; message: string }
  >({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading' });
    void (async () => {
      try {
        const preview = await getArtifactPreview(artifactId, controller.signal);
        setState({ status: 'ready', content: preview.content });
      } catch (error) {
        if (controller.signal.aborted) return;
        setState({
          status: 'error',
          message:
            error instanceof Error ? error.message : '预览加载失败，请下载或在 new window 打开。',
        });
      }
    })();
    return () => controller.abort();
  }, [artifactId, retry]);

  if (state.status === 'loading') {
    return <DeliverablePreviewSkeleton />;
  }
  if (state.status === 'error') {
    return (
      <div className="deliverables-preview-panel deliverables-preview-panel--error" role="alert">
        <strong>无法内联预览</strong>
        <span>{state.message}</span>
        <button className="secondary-button" type="button" onClick={() => setRetry((n) => n + 1)}>
          重试预览
        </button>
        <button
          className="secondary-button"
          type="button"
          onClick={() => void downloadArtifact(artifactId)}
        >
          下载文件
        </button>
      </div>
    );
  }
  if (
    fileKind === 'markdown' ||
    fileKind === 'text' ||
    NORMALIZED_DOCUMENT_FILE_KINDS.has(fileKind) ||
    isNormalizedDocumentPreview(fileKind, fileName)
  ) {
    return (
      <DeliverableMarkdownPanel
        content={state.content}
        showFormatNotice={isNormalizedDocumentPreview(fileKind, fileName)}
      />
    );
  }
  if (fileKind === 'json') {
    return (
      <div className="deliverables-preview-panel deliverables-preview-panel--text">
        <pre>{state.content}</pre>
      </div>
    );
  }
  return (
    <div className="deliverables-preview-panel deliverables-preview-panel--text">
      <pre>{state.content}</pre>
    </div>
  );
});

function ArtifactHtmlDetailActions({ artifact }: { artifact: ArtifactRef }) {
  const previewUrl = getArtifactPreviewUrl(artifact.artifactId);
  const [isExporting, setIsExporting] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  async function handleExportPptx() {
    if (isExporting) return;
    setIsExporting(true);
    toast.message('正在转换 PPTX，请稍候…');
    try {
      await exportArtifactPptx(artifact.artifactId);
      toast.success('PPTX 已开始下载');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'PPTX 导出失败，请稍后重试。');
    } finally {
      setIsExporting(false);
    }
  }

  return (
    <div className="artifact-html-detail-actions">
      <button
        type="button"
        className="secondary-button artifact-html-detail-actions__primary"
        onClick={() => {
          void handleExportPptx();
        }}
        disabled={isExporting}
        aria-busy={isExporting}
      >
        <FileText size={16} aria-hidden />
        {isExporting ? '正在导出…' : '下载 PPTX'}
      </button>
      <a
        className="secondary-button artifact-html-detail-actions__link"
        href={previewUrl}
        target="_blank"
        rel="noopener noreferrer"
      >
        <ArrowUpRight size={16} aria-hidden />
        在新窗口打开
      </a>
      <button
        type="button"
        className="secondary-button"
        onClick={() => {
          void downloadArtifact(artifact.artifactId);
        }}
      >
        <Download size={16} aria-hidden />
        下载 HTML
      </button>
      <button
        type="button"
        className="secondary-button"
        onClick={() => {
          setShareOpen(true);
        }}
      >
        <Share2 size={16} aria-hidden />
        分享
      </button>
      <ArtifactShareDialog
        artifact={artifact}
        open={shareOpen}
        onClose={() => {
          setShareOpen(false);
        }}
      />
    </div>
  );
}

const ArtifactHtmlPreview = memo(
  function ArtifactHtmlPreview({
    artifact,
    previewUrl,
  }: {
    artifact: ArtifactRef;
    previewUrl: string;
  }) {
    return (
      <HtmlPreviewPanel
        previewKey={artifact.artifactId}
        fileName={artifact.fileName}
        previewUrl={previewUrl}
        errorHint={`请使用「在新窗口打开」或「下载」查看 ${artifact.fileName}。`}
        errorActions={<ArtifactHtmlDetailActions artifact={artifact} />}
      />
    );
  },
  (prev, next) =>
    prev.previewUrl === next.previewUrl &&
    prev.artifact.artifactId === next.artifact.artifactId &&
    prev.artifact.fileName === next.artifact.fileName,
);

const ArtifactImagePreview = memo(
  function ArtifactImagePreview({
    artifact,
    previewUrl,
  }: {
    artifact: ArtifactRef;
    previewUrl: string;
  }) {
    const [retry, setRetry] = useState(0);
    const [imageState, setImageState] = useState<'loading' | 'ready' | 'error'>('loading');
    const [objectUrl, setObjectUrl] = useState<string | null>(null);

    useEffect(() => {
      const controller = new AbortController();
      setImageState('loading');
      setObjectUrl((previous) => {
        if (previous) URL.revokeObjectURL(previous);
        return null;
      });
      void (async () => {
        try {
          const url = await loadArtifactPreviewImageObjectUrl(
            artifact.artifactId,
            controller.signal,
          );
          if (controller.signal.aborted) {
            URL.revokeObjectURL(url);
            return;
          }
          setObjectUrl(url);
        } catch {
          if (controller.signal.aborted) return;
          setImageState('error');
        }
      })();
      return () => {
        controller.abort();
        setObjectUrl((previous) => {
          if (previous) URL.revokeObjectURL(previous);
          return null;
        });
      };
    }, [artifact.artifactId, retry]);

    return (
      <div className="deliverables-preview-panel deliverables-preview-panel--image">
        {imageState === 'loading' ? <DeliverablePreviewSkeleton overlay /> : null}
        {imageState === 'error' ? (
          <div
            className="deliverables-preview-panel deliverables-preview-panel--error"
            role="alert"
          >
            <strong>图片预览加载失败</strong>
            <button
              className="secondary-button"
              type="button"
              onClick={() => setRetry((n) => n + 1)}
            >
              重试预览
            </button>
            <span>请使用「在新窗口打开」或「下载」查看 {artifact.fileName}。</span>
            <a className="secondary-button" href={previewUrl} target="_blank" rel="noreferrer">
              在新窗口打开
            </a>
          </div>
        ) : null}
        {objectUrl ? (
          <img
            className={`deliverables-preview-image ${imageState === 'ready' ? 'is-ready' : ''}`}
            src={objectUrl}
            alt={artifact.logicalName ?? artifact.fileName}
            onLoad={() => setImageState('ready')}
            onError={() => setImageState('error')}
          />
        ) : null}
      </div>
    );
  },
  (prev, next) =>
    prev.previewUrl === next.previewUrl &&
    prev.artifact.artifactId === next.artifact.artifactId &&
    prev.artifact.fileName === next.artifact.fileName &&
    prev.artifact.logicalName === next.artifact.logicalName,
);

function ArtifactFallbackPreview({
  artifact,
  previewUrl,
}: {
  artifact: ArtifactRef;
  previewUrl: string;
}) {
  const kind = artifact.fileKind.toUpperCase();
  return (
    <div className="deliverables-preview-panel deliverables-preview-panel--fallback">
      <strong>{kind} 文件暂不支持内联预览</strong>
      <span>下载或在浏览器新窗口中打开以查看完整内容。</span>
      <a className="secondary-button" href={previewUrl} target="_blank" rel="noreferrer">
        在新窗口打开
      </a>
    </div>
  );
}

function ReportView({ report, sources: items }: { report: ReportView; sources: SourceView[] }) {
  return (
    <div className="report-view">
      <div className="view-toolbar">
        <div>
          <strong>{report.title}</strong>
          <span>{report.updated}</span>
        </div>
      </div>
      <div className="report-document">
        {report.content}
        <div className="report-sources">
          <h3>来源列表</h3>
          {items.map((source) => (
            <a key={source.id} href={source.url} target="_blank" rel="noreferrer">
              <span className="source-id">[{source.id}]</span>
              {source.title}
              <ArrowUpRight size={13} />
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
