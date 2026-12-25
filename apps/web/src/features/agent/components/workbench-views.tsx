import type { SpaceScope, SpaceState } from '../model/workbench-interaction';
import { focusedCall } from '../model/workspace-focus';
import { assignment, projectTown } from './town/projection';
import Town from './town/town';
import { runOutputs } from '../model/workbench-selection';
import {
  ArrowUpRight,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  Ellipsis,
  Eye,
  FileCode2,
  FileText,
  Globe,
  Image as ImageIcon,
  Link2,
  ListOrdered,
  ChevronDown,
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
import { MarkdownContent } from '../../../components/markdown-content';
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
import { Slider } from '../../../components/ui/slider';

import type {
  ReportView,
  SourceView,
  ToolCallView,
  WorkbenchFocusTarget,
  WorkbenchState,
  WorkspaceView,
} from '../model/types';
import type { ArtifactRef } from '@harness/agent-protocol';
import { getRunToolOutputUrl } from '../../../api/client';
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
import { parseJsonPreviewText } from '../../../lib/parse-json-preview';
import { AGENT_UI_COPY } from '../config/ui.constants';
import { isMcpPublicToolName } from '../model/tool-copy';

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

function buildSourceSummary(items: SourceView[]): string {
  const usedCount = items.filter((source) => source.kind === 'fetched' && source.used).length;
  const fetchedCount = items.filter((source) => source.kind === 'fetched').length;
  const clueCount = items.filter((source) => source.kind === 'clue').length;
  return fetchedCount
    ? `${usedCount} 个回答采用 · ${fetchedCount} 个已读取 · ${clueCount} 个搜索线索`
    : `${clueCount} 个搜索线索`;
}

export function resolveToolCallIndex(
  executions: ToolCallView[],
  focusTarget?: WorkbenchFocusTarget,
  artifacts?: ArtifactRef[],
): number {
  if (!executions.length) return 0;
  if (focusTarget?.kind === 'tool_call') {
    const index = executions.findIndex((tool) => tool.toolCallId === focusTarget.toolCallId);
    if (index >= 0) return index;
  }
  if (focusTarget?.kind === 'artifact') {
    const byArtifactId = executions.findIndex((tool) => tool.artifactId === focusTarget.artifactId);
    if (byArtifactId >= 0) return byArtifactId;
    const artifact = artifacts?.find((item) => item.artifactId === focusTarget.artifactId);
    if (artifact) {
      const byFileName = executions.findIndex(
        (tool) =>
          ARTIFACT_TOOL_NAMES.has(tool.toolName) &&
          (tool.title.includes(artifact.fileName) || tool.inputSummary.includes(artifact.fileName)),
      );
      if (byFileName >= 0) return byFileName;
    }
  }
  return executions.length - 1;
}

const ARTIFACT_TOOL_NAMES = new Set(['create_file', 'create_report', 'ppt_export']);

export function resolveArtifactForTool(
  tool: ToolCallView,
  artifacts?: ArtifactRef[],
): ArtifactRef | undefined {
  if (!artifacts?.length) return undefined;
  if (tool.artifactId) {
    return artifacts.find((item) => item.artifactId === tool.artifactId);
  }
  if (!ARTIFACT_TOOL_NAMES.has(tool.toolName)) return undefined;
  return undefined;
}

type WorkbenchShellProps = {
  offsets?: Map<string, number>;
  onScope?: (scope: SpaceScope) => void;
  resumeText?: string;
  state: SpaceState;
  onClose: () => void;
  onViewChange: (view: WorkspaceView) => void;
  onExecutionSelect: (tool: ToolCallView) => void;
  onResumeAutoFollow?: () => void;
  onReviseArtifact?: (artifact: ArtifactRef) => void;
  onRestoreArtifact?: (artifact: ArtifactRef) => void;
  onSelectArtifact?: (id: string) => void;
  thisRunOnly?: boolean;
  onArtifactDetailClose?: () => void;
  onDownloadAll?: () => void;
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
  onResumeAutoFollow,
  onReviseArtifact,
  onRestoreArtifact,
  onSelectArtifact,
  thisRunOnly,
  onArtifactDetailClose,
  onDownloadAll,
}: WorkbenchShellProps) {
  const snapshot = useMemo(() => projectTown(state), [state]);
  const workspace = state.activeView === 'tool_results';
  const currentTool = focusedCall(state);
  const toolIndex = currentTool
    ? state.executions.indexOf(currentTool)
    : resolveToolCallIndex(state.executions, state.focusTarget, state.artifacts);
  const selected = state.scope?.id ?? (currentTool ? assignment(currentTool)[0] : undefined);
  const scoped = state.scope ? snapshot.people[state.scope.id] : undefined;
  const pinned = state.followMode === 'pinned';
  const resident = state.scope;
  const records = resident ? (scoped?.history ?? []) : state.executions;
  const recordIndex = resident && currentTool ? records.indexOf(currentTool) : toolIndex;
  const selectRecord = (tool: ToolCallView) => {
    if (resident) onScope?.({ ...resident, toolCallId: tool.toolCallId });
    else onExecutionSelect(tool);
  };
  const previousRun = useRef<string | undefined>(undefined);
  const intent = useRef(false);
  const viewport = useRef<HTMLDivElement>(null);
  const readingId =
    state.activeView === 'deliverables'
      ? state.focusTarget?.kind === 'artifact'
        ? state.focusTarget.artifactId
        : 'list'
      : currentTool?.toolCallId;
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
    const sameRun = previousRun.current === state.runId;
    previousRun.current = state.open && workspace ? state.runId : undefined;
    if (!panel || !state.open) return;
    if (workspace && sameRun) {
      // Keep any visible part of the map. Only rewind the previous tool's content.
      const map = panel.querySelector<HTMLElement>('.town-top');
      if (map) panel.scrollTop = Math.min(panel.scrollTop, map.offsetHeight);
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
  }, [scrollKey, offsets, state.open, state.activeView, state.runId, workspace]);
  const tabListId = useId();
  const visibleTabs = WORKBENCH_TABS;
  const activeView = (
    <WorkbenchActiveView
      state={state}
      toolIndex={toolIndex}
      onReviseArtifact={onReviseArtifact}
      onRestoreArtifact={onRestoreArtifact}
      onSelectArtifact={onSelectArtifact}
      thisRunOnly={thisRunOnly}
      onArtifactDetailClose={onArtifactDetailClose}
      onDownloadAll={onDownloadAll}
    />
  );
  const selectScope = (scope: SpaceScope) => {
    if (resident?.id === scope.id) onResumeAutoFollow?.();
    else onScope?.(scope);
  };
  const hasFooter = workspace && records.length > 0 && recordIndex >= 0;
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
                if (!intent.current || (pinned && (!resident || resident.toolCallId))) return;
                if (workspace && el !== e.currentTarget) return;
                if (el.scrollHeight <= el.clientHeight) return;
                intent.current = false;
                if (state.activeView === 'tool_results' && currentTool) {
                  selectRecord(currentTool);
                } else if (
                  state.activeView === 'deliverables' &&
                  state.focusTarget?.kind === 'artifact'
                )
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
                  snapshot={snapshot}
                  selected={selected}
                  onScope={selectScope}
                >
                  {scoped && (
                    <ScopeContents
                      key={state.scope?.kind + String(scoped.id)}
                      state={state}
                      person={scoped}
                      onFile={onSelectArtifact}
                    />
                  )}
                  {(!scoped || currentTool) && activeView}
                </Town>
              ) : (
                activeView
              )}
            </div>
            {showResumeFloat ? (
              <div
                className={
                  workspace
                    ? hasFooter
                      ? 'workbench-follow-resume-float workbench-follow-resume-float--above-footer'
                      : 'workbench-follow-resume-float workbench-follow-resume-float--bottom'
                    : 'workbench-follow-resume-float'
                }
              >
                <button
                  type="button"
                  className="workbench-follow-resume-fab"
                  onClick={onResumeAutoFollow}
                >
                  {resumeButtonLabel}
                </button>
              </div>
            ) : null}
            {hasFooter ? (
              <ToolCallSliderFooter
                executions={records}
                label={resident && scoped ? scoped.name + '的记录' : '执行记录'}
                index={recordIndex}
                onIndexChange={(nextIndex) => {
                  const tool = records[nextIndex];
                  if (tool) selectRecord(tool);
                }}
              />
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

function ToolCallSliderFooter({
  label,
  executions,
  index,
  onIndexChange,
}: {
  executions: ToolCallView[];
  index: number;
  label: string;
  onIndexChange: (index: number) => void;
}) {
  const max = Math.max(0, executions.length - 1);
  const canPrev = index > 0;
  const canNext = index < max;
  return (
    <footer className="workbench-tool-slider">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" className="workbench-tool-slider__label wb-history-trigger">
            <ListOrdered size={15} aria-hidden /> {label} {index + 1} / {executions.length}
            <ChevronDown size={14} aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="wb-history" aria-label={label}>
          {executions.map((item, i) => (
            <DropdownMenuItem
              className="wb-history-item"
              key={item.toolCallId}
              aria-current={i === index ? 'step' : undefined}
              onSelect={() => onIndexChange(i)}
            >
              <span>{i + 1}</span>
              <span className="wb-history-title" title={item.title}>
                {item.title}
              </span>
              <span data-status={item.status}>{TOOL_STATUS_COPY[item.status]}</span>
              <span>{item.status === 'running' ? '' : item.elapsed}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="workbench-tool-slider__row">
        <button
          className="icon-button workbench-tool-slider__step"
          type="button"
          aria-label="上一步"
          disabled={!canPrev}
          onClick={() => onIndexChange(index - 1)}
        >
          <ChevronLeft size={18} />
        </button>
        <Slider
          className="workbench-tool-slider__control"
          min={0}
          disabled={max === 0}
          max={max || 1}
          step={1}
          value={[index]}
          onValueChange={(value) => {
            const next = value[0];
            if (next !== undefined) onIndexChange(next);
          }}
        />
        <button
          className="icon-button workbench-tool-slider__step"
          type="button"
          aria-label="下一步"
          disabled={!canNext}
          onClick={() => onIndexChange(index + 1)}
        >
          <ChevronRight size={18} />
        </button>
      </div>
    </footer>
  );
}

function ScopeContents({
  state,
  person,
  onFile,
}: {
  state: WorkbenchState;
  person: ReturnType<typeof projectTown>['people'][number];
  onFile?: (id: string) => void;
}) {
  const { id, history } = person;
  const files = id === 3 || id === 4 ? runOutputs(state) : [];
  const sources =
    id < 2 ? state.sources.filter((s) => id === 0 || s.kind === 'fetched') : [];
  const plan = id === 5 ? state.plan?.plan : undefined;
  if (history.length && !files.length && !plan?.length && !sources.length) return null;
  return (
    <div className="space-contents">
      {plan?.length ? (
        <ol className="space-plan">
          {plan.map((p, i) => (
            <li key={i} aria-current={p.status === 'in_progress' ? 'step' : undefined}>
              <span>{p.status === 'completed' ? '✓' : i + 1}</span>
              {p.step}
            </li>
          ))}
        </ol>
      ) : null}
      {files.map((f) => (
        <button
          key={f.artifactId}
          className="space-record"
          type="button"
          onClick={() => onFile?.(f.artifactId)}
        >
          <FileText size={16} />
          <span>{f.fileName}</span>
          <small>查看文件</small>
        </button>
      ))}
      {sources.length > 0 && (
        <details>
          <summary>{id === 0 ? '全部来源' : '已读来源'} · {sources.length}</summary>
          <SourcesView sources={sources} />
        </details>
      )}
      {!history.length && !sources.length && !files.length && !plan?.length && (
        <p>{person.name} · {person.detail}</p>
      )}
    </div>
  );
}

function WorkbenchActiveView({
  state,
  toolIndex,
  onReviseArtifact,
  onRestoreArtifact,
  onSelectArtifact,
  thisRunOnly,
  onArtifactDetailClose,
  onDownloadAll,
}: {
  state: WorkbenchState;
  toolIndex: number;
  onReviseArtifact?: (artifact: ArtifactRef) => void;
  onRestoreArtifact?: (artifact: ArtifactRef) => void;
  onSelectArtifact?: (id: string) => void;
  thisRunOnly?: boolean;
  onArtifactDetailClose?: () => void;
  onDownloadAll?: () => void;
}) {
  if (state.activeView === 'deliverables') {
    return (
      <DeliverablesView
        state={state}
        onRevise={onReviseArtifact}
        onRestore={onRestoreArtifact}
        onSelectArtifact={onSelectArtifact}
        thisRunOnly={thisRunOnly}
        onDetailClose={onArtifactDetailClose}
        onDownloadAll={onDownloadAll}
      />
    );
  }
  return (
    <ToolResultsView
      key={state.executions[toolIndex]?.toolCallId}
      target={state.focusTarget}
      executions={state.executions}
      sources={state.sources}
      toolIndex={toolIndex}
    />
  );
}

function ToolResultsView({
  target,
  executions,
  sources,
  toolIndex,
}: {
  executions: ToolCallView[];
  sources: SourceView[];
  target?: WorkbenchFocusTarget;
  toolIndex: number;
}) {
  const selectedTool = executions[toolIndex];
  const relatedSources = useMemo(() => {
    if (!selectedTool) return sources;
    const scoped = sources.filter((source) =>
      source.toolCallIds?.includes(selectedTool.toolCallId),
    );
    if (selectedTool.toolName === 'web_fetch') return scoped;
    return scoped.length ? scoped : sources;
  }, [selectedTool, sources]);

  if (!executions.length) {
    if (sources.length) return <SourcesView sources={sources} />;
    return (
      <div className="execution-empty workbench-empty-state m-4">
        <span className="workbench-empty-state__title">暂无过程记录</span>
        <span className="workbench-empty-state__hint">
          助手的检索、读取与命令执行会显示在这里。
        </span>
      </div>
    );
  }

  return (
    <div className="tool-results-view tool-results-view--fill">
      {selectedTool &&
        (selectedTool.terminal ||
          selectedTool.toolName === 'web_fetch' ||
          selectedTool.toolName === 'web_search') && (
          <DeliverablesPageHeader
            title={
              <>
                <span className="deliverables-page-header__filename">
                  {selectedTool?.title ?? selectedTool?.toolName ?? '执行步骤'}
                </span>
                {selectedTool?.elapsed ? (
                  <span className="deliverables-page-header__version">{selectedTool.elapsed}</span>
                ) : null}
              </>
            }
          />
        )}
      {selectedTool ? (
        <ToolResultBody target={target} tool={selectedTool} sources={relatedSources} />
      ) : (
        <div className="execution-empty workbench-empty-state">
          <span className="workbench-empty-state__title">执行详情暂不可用</span>
          <span className="workbench-empty-state__hint">
            请切换上一步或下一步，或等待当前工具完成。
          </span>
        </div>
      )}
    </div>
  );
}

function ToolResultBody({
  target,
  tool,
  sources,
}: {
  tool: ToolCallView;
  target?: WorkbenchFocusTarget;
  sources: SourceView[];
  artifacts?: ArtifactRef[];
}) {
  if (tool.toolName === 'bash' && tool.terminal) {
    return (
      <BashTerminalPanel
        key={tool.toolCallId}
        terminal={tool.terminal}
        status={tool.status}
        contextLabel={tool.runId.slice(0, 8)}
      />
    );
  }
  if (
    tool.toolName === 'web_fetch' &&
    (sources.length > 0 || parseWebFetchItems(tool.outputPreview).length > 0)
  ) {
    return <WebFetchResultView tool={tool} sources={sources} />;
  }
  if (tool.toolName === 'web_search' && sources.length) {
    return <SourcesView sources={sources} compact />;
  }
  if (isMcpPublicToolName(tool.toolName)) {
    return (
      <McpToolResultView
        target={target}
        key={
          tool.toolCallId + (target?.kind === 'tool_call' ? (target.marketPoint?.date ?? '') : '')
        }
        tool={tool}
      />
    );
  }
  const isInFlight =
    tool.status === 'running' || tool.status === 'pending' || tool.status === 'waiting';
  return (
    <article className="execution-detail" key={tool.toolCallId} tabIndex={-1}>
      <div className="execution-detail-heading">
        <div className="execution-detail-heading__copy">
          <span className="tool-name">{tool.toolName}</span>
          <div className="execution-detail-heading__title">{tool.title}</div>
        </div>
        <span className={`execution-status execution-status--${tool.status}`}>
          {TOOL_STATUS_COPY[tool.status] ?? tool.status}
        </span>
      </div>
      <p>{tool.detail}</p>
      <dl>
        <div>
          <dt>业务输入</dt>
          <dd>{tool.inputSummary || '—'}</dd>
        </div>
        <div>
          <dt>结果摘要</dt>
          <dd>
            {tool.outputSummary
              ? tool.outputSummary
              : isInFlight
                ? '执行中，结果尚未生成'
                : tool.detail || '已完成'}
          </dd>
        </div>
        <div className="execution-metrics">
          <span>耗时 {tool.elapsed}</span>
          {tool.resultCount !== undefined ? <span>{tool.resultCount} 条结果</span> : null}
          {tool.sourceCount !== undefined ? <span>{tool.sourceCount} 个来源</span> : null}
          {tool.outputBytes !== undefined ? (
            <span>{tool.outputBytes.toLocaleString('zh-CN')} 字节</span>
          ) : null}
        </div>
      </dl>
      {tool.outputPreview ? <ToolOutputPreviewSection tool={tool} /> : null}
    </article>
  );
}

function parseStrictJsonPreview(text: string | undefined): unknown {
  if (!text) return null;
  const trimmed = text.trimStart();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
  const parsed = parseJsonPreviewText(text);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && '_unparsed' in parsed) {
    return null;
  }
  return parsed;
}

function ToolOutputPreviewSection({ tool }: { tool: ToolCallView }) {
  const [openingFullOutput, setOpeningFullOutput] = useState(false);
  const parsedOutput = useMemo(
    () => parseStrictJsonPreview(tool.outputPreview),
    [tool.outputPreview],
  );
  const canOpenFullOutput = Boolean(tool.outputRef ?? tool.outputPreviewTruncated);

  async function openFullOutput(): Promise<void> {
    if (openingFullOutput) return;
    setOpeningFullOutput(true);
    try {
      const payload = await getRunToolOutputUrl(tool.runId, tool.toolCallId);
      window.open(payload.url, '_blank', 'noopener,noreferrer');
    } catch {
      toast.error('无法获取完整工具输出，请稍后重试。');
    } finally {
      setOpeningFullOutput(false);
    }
  }

  return (
    <div className="execution-detail__output">
      {parsedOutput ? (
        <div className="mcp-tool-result-json">
          <JsonViewer
            value={parsedOutput}
            label="工具返回"
            copyAriaLabel="复制工具返回 JSON"
            regionAriaLabel="工具返回 JSON"
          />
        </div>
      ) : (
        <div className="execution-detail__output-text">
          <div className="mcp-tool-result-call__label">工具返回</div>
          <pre className="execution-detail__output-pre">{tool.outputPreview}</pre>
        </div>
      )}
      {canOpenFullOutput ? (
        <button
          type="button"
          className="mcp-tool-result-open-full"
          disabled={openingFullOutput}
          onClick={() => void openFullOutput()}
        >
          {openingFullOutput ? '正在获取链接…' : '查看完整输出'}
        </button>
      ) : null}
    </div>
  );
}

function McpToolResultView({
  tool,
  target,
}: {
  tool: ToolCallView;
  target?: WorkbenchFocusTarget;
}) {
  const [openingFullOutput, setOpeningFullOutput] = useState(false);
  const callDescription = tool.outputSummary ?? tool.inputSummary;
  const parsedOutput = useMemo(
    () =>
      tool.outputPreview !== undefined && tool.outputPreview.length > 0
        ? parseJsonPreviewText(tool.outputPreview)
        : null,
    [tool.outputPreview],
  );
  const canOpenFullOutput = Boolean(tool.outputRef ?? tool.outputPreviewTruncated);

  async function openFullOutput(): Promise<void> {
    if (openingFullOutput) return;
    setOpeningFullOutput(true);
    try {
      const payload = await getRunToolOutputUrl(tool.runId, tool.toolCallId);
      window.open(payload.url, '_blank', 'noopener,noreferrer');
    } catch {
      toast.error('无法获取完整工具输出，请稍后重试。');
    } finally {
      setOpeningFullOutput(false);
    }
  }

  return (
    <article
      className="execution-detail execution-detail--mcp execution-detail--mcp-panel"
      key={tool.toolCallId}
      tabIndex={-1}
    >
      <div className="execution-detail-heading mcp-tool-result-header">
        <div className="execution-detail-heading__copy">
          <div className="execution-detail-heading__title">{tool.title}</div>
        </div>
        <span className={`execution-status execution-status--${tool.status}`}>
          {TOOL_STATUS_COPY[tool.status] ?? tool.status}
        </span>
      </div>
      {target?.kind === 'tool_call' && target.toolCallId === tool.toolCallId && target.marketPoint ? (
        <Suspense fallback={null}>
          <LazyMarketPoint tool={tool} target={target} />
        </Suspense>
      ) : null}
      <div className="mcp-tool-result-call">
        <span className="mcp-tool-result-call__label">调用说明</span>
        <p className="mcp-tool-result-call__text" title={callDescription || undefined}>
          {callDescription || '—'}
        </p>
      </div>
      {parsedOutput ? (
        <div className="mcp-tool-result-json">
          <JsonViewer
            value={parsedOutput}
            label="工具返回"
            copyAriaLabel="复制工具返回 JSON"
            regionAriaLabel="MCP 工具返回 JSON"
          />
        </div>
      ) : tool.status === 'completed' ? (
        <p className="execution-detail__empty mcp-tool-result-empty">暂无可展示的 JSON 预览。</p>
      ) : null}
      {canOpenFullOutput ? (
        <button
          type="button"
          className="mcp-tool-result-open-full"
          disabled={openingFullOutput}
          onClick={() => void openFullOutput()}
        >
          {openingFullOutput ? '正在获取链接…' : '查看完整输出'}
        </button>
      ) : null}
      <footer className="mcp-tool-result-footer execution-metrics">
        <span>耗时 {tool.elapsed}</span>
        {tool.outputBytes !== undefined ? <span>{tool.outputBytes.toLocaleString('zh-CN')} 字节</span> : null}
      </footer>
    </article>
  );
}

function sourceCaption(source: SourceView): string {
  if (source.kind === 'clue') return '搜索线索，尚未读取正文';
  if (source.used) return '回答采用的已读来源';
  return '已读取并保存相关原文';
}

const TOOL_STATUS_COPY: Record<ToolCallView['status'], string> = {
  pending: '等待中',
  running: '执行中',
  waiting: '等待确认',
  cancelling: '取消中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

type WebFetchOutcomeItem = {
  requestedUrl: string;
  status: 'succeeded' | 'failed' | 'skipped';
  title?: string;
  code?: string;
  detail?: string;
};

function parseWebFetchItems(outputPreview: string | undefined): WebFetchOutcomeItem[] {
  if (!outputPreview) return [];
  const parsed = parseStrictJsonPreview(outputPreview);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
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

function WebFetchResultView({ tool, sources }: { tool: ToolCallView; sources: SourceView[] }) {
  const statusLabel = TOOL_STATUS_COPY[tool.status] ?? tool.status;
  const failedItems = useMemo(
    () => parseWebFetchItems(tool.outputPreview).filter((item) => item.status !== 'succeeded'),
    [tool.outputPreview],
  );
  return (
    <div className="web-fetch-view">
      <div className="web-fetch-view__summary">
        <div className="web-fetch-view__summary-top">
          <span className={`execution-status execution-status--${tool.status}`}>{statusLabel}</span>
          {tool.outputSummary ? (
            <span className="web-fetch-view__summary-text">{tool.outputSummary}</span>
          ) : null}
        </div>
        {tool.inputSummary ? (
          <div className="web-fetch-view__query" title={tool.inputSummary}>
            {tool.inputSummary}
          </div>
        ) : null}
      </div>
      {sources.length ? (
        <div className="web-fetch-view__list">
          {sources.map((source) => (
            <WebFetchSourceCard key={source.id} source={source} />
          ))}
        </div>
      ) : null}
      {failedItems.length ? (
        <div className="web-fetch-failures" role="region" aria-label="未读取成功的网页">
          {failedItems.map((item) => (
            <div className="web-fetch-failure-row" key={`${item.status}:${item.requestedUrl}`}>
              <div className="web-fetch-failure-row__top">
                <span
                  className={`execution-status execution-status--${item.status === 'skipped' ? 'cancelled' : 'failed'}`}
                >
                  {item.status === 'skipped' ? '已跳过' : '读取失败'}
                </span>
                <a
                  className="web-fetch-failure-row__url"
                  href={item.requestedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {item.requestedUrl}
                </a>
              </div>
              {item.detail || item.code ? (
                <div className="web-fetch-failure-row__detail">
                  {item.detail ?? '无法读取网页内容。'}
                  {item.code ? <span className="web-fetch-failure-row__code">{item.code}</span> : null}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function isLikelyJsonText(text: string): boolean {
  const trimmed = text.trimStart();
  return trimmed.startsWith('{') || trimmed.startsWith('[');
}

function WebFetchTextContent({ text, contentType }: { text: string; contentType?: string }) {
  const looksJson = Boolean(contentType?.toLowerCase().includes('json') || isLikelyJsonText(text));
  const parsedJson = useMemo(() => parseStrictJsonPreview(text), [text]);
  if (parsedJson) {
    return (
      <div className="mcp-tool-result-json">
        <JsonViewer
          value={parsedJson}
          label="响应 JSON"
          copyAriaLabel="复制网页 JSON"
          regionAriaLabel="网页返回 JSON"
        />
      </div>
    );
  }
  if (looksJson) {
    return <pre className="web-fetch-card__pre">{text}</pre>;
  }
  return <MarkdownContent>{text}</MarkdownContent>;
}

function WebFetchSourceCard({ source }: { source: SourceView }) {
  const passages = useMemo(
    () =>
      [...(source.passages ?? [])].sort(
        (left, right) => left.locator.position.start - right.locator.position.start,
      ),
    [source.passages],
  );
  const primaryPassages = passages.slice(0, 2);
  const extraPassages = passages.slice(2);
  const metaItems = [
    source.contentType,
    source.cacheStatus ? (source.cacheStatus === 'hit' ? '缓存命中' : '实时读取') : undefined,
    source.used ? '回答采用' : undefined,
    source.truncated ? '正文已截断' : undefined,
    passages.length ? `${passages.length} 段原文` : undefined,
  ].filter((item): item is string => Boolean(item));

  return (
    <article className="web-fetch-card">
      <div className="web-fetch-card__header">
        <a
          className="source-result-row__title web-fetch-card__title"
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          <Link2 className="source-result-row__icon" size={15} aria-hidden />
          <span>{source.title}</span>
          <ArrowUpRight className="web-fetch-card__external" size={14} aria-hidden />
        </a>
        {source.domain && source.domain !== source.title ? (
          <span className="web-fetch-card__domain">{source.domain}</span>
        ) : null}
      </div>
      {metaItems.length ? (
        <div className="web-fetch-card__meta">
          {metaItems.map((item) => (
            <span key={item} className="web-fetch-card__badge">
              {item}
            </span>
          ))}
        </div>
      ) : null}
      <div className="web-fetch-card__body">
        {passages.length === 1 ? (
          <div className="web-fetch-card__passage">
            {passages[0]!.locator.sectionPath?.length ? (
              <div className="passage-section">{passages[0]!.locator.sectionPath.join(' / ')}</div>
            ) : null}
            <WebFetchTextContent text={passages[0]!.text} contentType={source.contentType} />
          </div>
        ) : passages.length > 1 ? (
          <>
            {primaryPassages.map((passage) => (
              <div className="web-fetch-card__passage" key={passage.passageId}>
                {passage.locator.sectionPath?.length ? (
                  <div className="passage-section">{passage.locator.sectionPath.join(' / ')}</div>
                ) : null}
                <WebFetchTextContent text={passage.text} contentType={source.contentType} />
              </div>
            ))}
            {extraPassages.length ? (
              <details className="candidate-passages">
                <summary>展开其余 {extraPassages.length} 段原文</summary>
                <div className="candidate-passage-list">
                  {extraPassages.map((passage) => (
                    <div className="candidate-passage" key={passage.passageId}>
                      {passage.locator.sectionPath?.length ? (
                        <div className="passage-section">
                          {passage.locator.sectionPath.join(' / ')}
                        </div>
                      ) : null}
                      <WebFetchTextContent text={passage.text} contentType={source.contentType} />
                    </div>
                  ))}
                </div>
              </details>
            ) : null}
          </>
        ) : source.excerpt ? (
          <WebFetchTextContent text={source.excerpt} contentType={source.contentType} />
        ) : null}
      </div>
    </article>
  );
}

function SourcesView({ sources: items, compact }: { sources: SourceView[]; compact?: boolean }) {
  if (compact) {
    return (
      <div className="sources-view sources-view--compact">
        <ul className="source-result-list" role="list">
          {items.map((source) => (
            <li className="source-result-row" key={source.id}>
              <a
                className="source-result-row__title"
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Link2 className="source-result-row__icon" size={15} aria-hidden />
                <span>{source.title}</span>
              </a>
              {source.excerpt ? (
                <p className="source-result-row__snippet">{source.excerpt}</p>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  const sourceSummary = buildSourceSummary(items);
  return (
    <div className="sources-view">
      <div className="sources-view__summary">
        <div className="sources-view__summary-text">
          <span className="sources-view__summary-label">来源</span>
          <span>{sourceSummary}</span>
        </div>
      </div>
      <div className="source-list">
        {items.map((source) => (
          <article className="source-item" key={source.id}>
            <div className="source-item-top">
              <span className="source-id">{source.id}</span>
              <span className="source-domain">{source.domain}</span>
              <a
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`打开来源 ${source.title}`}
              >
                <ArrowUpRight size={14} />
              </a>
            </div>
            <h3>{source.title}</h3>
            <p>{source.excerpt}</p>
            {source.kind === 'fetched' ? (
              <>
                <div className="candidate-meta">
                  {source.author ? <span>{source.author}</span> : null}
                  {source.publishedAt ? <span>{source.publishedAt}</span> : null}
                  {source.contentType ? <span>{source.contentType}</span> : null}
                  {source.cacheStatus ? (
                    <span>{source.cacheStatus === 'hit' ? '缓存命中' : '实时读取'}</span>
                  ) : null}
                  {source.truncated ? <span>正文已截断</span> : null}
                </div>
                <span className="candidate-label">
                  {source.used ? '回答采用的已读来源' : '已读取网页'}
                </span>
                {source.passages?.length ? (
                  <details className="candidate-passages">
                    <summary>查看 {source.passages.length} 段原文</summary>
                    <div className="candidate-passage-list">
                      {source.passages.map((passage) => (
                        <article className="candidate-passage" key={passage.passageId}>
                          {passage.locator.sectionPath?.length ? (
                            <div className="passage-section">
                              {passage.locator.sectionPath.join(' / ')}
                            </div>
                          ) : null}
                          <MarkdownContent>{passage.text}</MarkdownContent>
                          <small>
                            位置 {passage.locator.position.start}–{passage.locator.position.end}
                          </small>
                        </article>
                      ))}
                    </div>
                  </details>
                ) : null}
              </>
            ) : null}
            <small>
              {source.provider ? `${source.provider} · ` : ''}
              {source.time} · {sourceCaption(source)}
            </small>
          </article>
        ))}
      </div>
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

const ArtifactPreviewBody = memo(function ArtifactPreviewBody({ artifact }: { artifact: ArtifactRef }) {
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
}, (prev, next) => sameArtifactPreview(prev.artifact, next.artifact));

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
          message: error instanceof Error ? error.message : '预览加载失败，请下载或在 new window 打开。',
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
      toast.error(
        error instanceof Error ? error.message : 'PPTX 导出失败，请稍后重试。',
      );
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

const ArtifactHtmlPreview = memo(function ArtifactHtmlPreview({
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
}, (prev, next) =>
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
