import { useLandingLandscapePreference } from '../model/landing-landscape-preference';
import { fileToolResult } from './file-tool-result';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ArtifactRef } from '@harness/agent-protocol';
import { ArrowUpRight, Check, ChevronRight, Circle, Link2, Loader2, Search } from 'lucide-react';
import { MarkdownContent } from '../../../components/markdown-content';
import { JsonViewer } from '../../../components/ui/json-viewer';
import { BashTerminalPanel } from '../elements/bash-terminal-panel';
import type { SourceView, ToolCallView, WorkbenchFocusTarget } from '../model/types';
import {
  formatToolHeadline,
  formatToolRowMeta,
  parseStrictJsonPreview,
  parseWebFetchOutcomes,
  pickFallbackTool,
  sourcesForTool,
  type WebFetchOutcomeItem,
  type WorkspaceDeskProjection,
  type WorkspacePlanSummary,
} from '../model/workspace-projection';
import { downloadArtifact } from '../../../api/client';
import { active, assignment, residents, statusText } from './town/projection';

const LazyMarketPoint = lazy(() => import('../slots/market/market-point'));

export const TOOL_STATUS_COPY: Record<ToolCallView['status'], string> = {
  pending: '等待中',
  running: '执行中',
  waiting: '等待确认',
  cancelling: '取消中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

export function ResidentFace({ id }: { id: number }) {
  return (
    <span
      className="town-face desk-resident-face"
      aria-hidden="true"
      style={{ backgroundPositionY: `${(id * 100) / (residents.length - 1)}%` }}
    />
  );
}

function formatArtifactSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function fileExtMeta(fileKind: ArtifactRef['fileKind']): { label: string; tone: string } {
  switch (fileKind) {
    case 'pdf':
      return { label: 'PDF', tone: 'is-pdf' };
    case 'xlsx':
    case 'csv':
      return { label: fileKind.toUpperCase(), tone: 'is-sheet' };
    case 'pptx':
      return { label: 'PPTX', tone: 'is-slide' };
    case 'markdown':
      return { label: 'MD', tone: 'is-doc' };
    case 'image':
      return { label: 'IMG', tone: 'is-img' };
    case 'html':
      return { label: 'HTML', tone: 'is-web' };
    default:
      return { label: fileKind.toUpperCase(), tone: 'is-doc' };
  }
}

export function DeskDeliverableCard({
  artifact,
  producerName,
  onSelectArtifact,
  onDownload,
}: {
  artifact: ArtifactRef;
  producerName?: string;
  onSelectArtifact?: (id: string) => void;
  onDownload?: () => void;
}) {
  const ext = fileExtMeta(artifact.fileKind);
  return (
    <div className="desk-file-row">
      <div className={`desk-file-ext ${ext.tone}`} aria-hidden="true">
        {ext.label}
      </div>
      <div className="desk-file-row__info">
        <div className="desk-file-row__name" title={artifact.fileName}>
          {artifact.fileName}
        </div>
        <div className="desk-file-row__size">
          {formatArtifactSize(artifact.size)}
          {producerName ? ` · 由 ${producerName} 交付` : ''}
        </div>
      </div>
      {onDownload ? (
        <button type="button" className="desk-file-row__btn" onClick={onDownload}>
          下载
        </button>
      ) : null}
      {onSelectArtifact ? (
        <button
          type="button"
          className="desk-file-row__btn"
          onClick={() => onSelectArtifact(artifact.artifactId)}
        >
          查看
        </button>
      ) : null}
    </div>
  );
}

function isLikelyJsonText(text: string): boolean {
  const trimmed = text.trimStart();
  return trimmed.startsWith('{') || trimmed.startsWith('[');
}

export function WebFetchTextContent({ text, contentType }: { text: string; contentType?: string }) {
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

export function WebFetchSourceCard({ source }: { source: SourceView }) {
  const passages = useMemo(
    () =>
      [...(source.passages ?? [])].sort(
        (left, right) => left.locator.position.start - right.locator.position.start,
      ),
    [source.passages],
  );

  return (
    <article className="web-fetch-card">
      <div className="web-fetch-card__header">
        <a
          className="source-result-row__title web-fetch-card__title"
          href={source.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          <span>{source.title}</span>
          <ArrowUpRight className="web-fetch-card__external" size={13} aria-hidden />
        </a>
        {source.domain && source.domain !== source.title ? (
          <span className="web-fetch-card__domain">{source.domain}</span>
        ) : null}
      </div>
      <div className="web-fetch-card__body">
        {passages.length > 0 ? (
          passages.map((passage) => (
            <div className="web-fetch-card__passage" key={passage.passageId}>
              {passage.locator.sectionPath?.length ? (
                <div className="passage-section">{passage.locator.sectionPath.join(' / ')}</div>
              ) : null}
              <WebFetchTextContent text={passage.text} contentType={source.contentType} />
            </div>
          ))
        ) : source.excerpt ? (
          <WebFetchTextContent text={source.excerpt} contentType={source.contentType} />
        ) : null}
      </div>
    </article>
  );
}

export function WebFetchFailureList({ items }: { items: WebFetchOutcomeItem[] }) {
  if (!items.length) return null;
  return (
    <div className="web-fetch-failures" role="region" aria-label="未读取成功的网页">
      {items.map((item) => (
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
  );
}

function sourceCaption(source: SourceView): string {
  if (source.kind === 'clue') return '搜索线索，尚未读取正文';
  if (source.used) return '回答采用的已读来源';
  return '已读取并保存相关原文';
}

function buildSourceSummary(items: SourceView[]): string {
  const usedCount = items.filter((source) => source.kind === 'fetched' && source.used).length;
  const fetchedCount = items.filter((source) => source.kind === 'fetched').length;
  const clueCount = items.filter((source) => source.kind === 'clue').length;
  return fetchedCount
    ? `${usedCount} 个回答采用 · ${fetchedCount} 个已读取 · ${clueCount} 个搜索线索`
    : `${clueCount} 个搜索线索`;
}

export function SourcesView({
  sources: items,
  compact,
}: {
  sources: SourceView[];
  compact?: boolean;
}) {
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

function DeskDrawerCollapse({ open, children }: { open: boolean; children: ReactNode }) {
  const [rendered, setRendered] = useState(open);
  const [expanded, setExpanded] = useState(open);

  useEffect(() => {
    if (open) {
      setRendered(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setExpanded(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }
    setExpanded(false);
    const timer = window.setTimeout(() => setRendered(false), 180);
    return () => window.clearTimeout(timer);
  }, [open]);

  if (!rendered) return null;

  return (
    <div className="desk-drawer-collapse" data-open={expanded ? 'true' : 'false'}>
      <div className="desk-drawer-collapse__inner">
        <div className="desk-item-drawer">{children}</div>
      </div>
    </div>
  );
}

function DeskPlanRow({
  plan,
  live,
  defaultOpen = false,
}: {
  plan: WorkspacePlanSummary;
  live: boolean;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const activeStep = plan.items.find((item) => item.status === 'in_progress');
  const done = plan.completed === plan.total;
  const headline = done ? '全部计划步骤已完成' :
    (activeStep ?? plan.items.find((item) => item.status === 'pending'))?.step ?? '任务计划';
  const statusLabel = done ? '已完成' : live ? '进行中' :
    plan.status && plan.status !== 'completed' ? statusText[plan.status] : '未完成';

  return (
    <section className="desk-section" aria-label="任务计划">
      <div className="desk-section__header">
        <span className="desk-section__title">任务计划</span>
        <span className="desk-section__count">
          {plan.completed} / {plan.total}
        </span>
      </div>
      <div className="desk-surface-list">
        <button
          type="button"
          className={`desk-list-row ${open ? 'is-open' : ''}`}
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span className="desk-list-row__title" title={headline}>
            {headline}
          </span>
          <span className={`desk-list-row__meta ${live && !done ? 'is-live' : ''}`}>{statusLabel}</span>
          <span
            className="desk-list-row__chev"
            data-open={open ? 'true' : 'false'}
            aria-hidden="true"
          >
            <ChevronRight size={15} />
          </span>
        </button>
        <DeskDrawerCollapse open={open}>
          <ol className="desk-plan-list">
            {plan.items.map((item, idx) => (
              <li
                key={idx}
                className={`desk-plan-item is-${item.status}`}
                aria-current={item.status === 'in_progress' ? 'step' : undefined}
              >
                <span className="desk-plan-item__icon" aria-hidden="true">
                  {item.status === 'completed' ? (
                    <Check size={13} />
                  ) : item.status === 'in_progress' && live ? (
                    <Loader2 size={13} className="is-spinning" />
                  ) : (
                    <Circle size={11} />
                  )}
                </span>
                <span className="desk-plan-item__text">{item.step}</span>
              </li>
            ))}
          </ol>
        </DeskDrawerCollapse>
      </div>
    </section>
  );
}

export function DeskSearchHitList({ sources }: { sources: SourceView[] }) {
  return (
    <ul className="desk-hit-list" role="list">
      {sources.map((source, index) => (
        <li className="desk-hit-item" key={source.id}>
          <a className="desk-hit-row" href={source.url} target="_blank" rel="noopener noreferrer">
            <span className="desk-hit-row__index" aria-hidden="true">
              {index + 1}
            </span>
            <span className="desk-hit-row__title" title={source.title}>
              {source.title}
            </span>
            <span className="desk-hit-row__domain">{source.domain}</span>
            <ArrowUpRight className="desk-hit-row__ext" size={13} aria-hidden="true" />
          </a>
        </li>
      ))}
    </ul>
  );
}

function ToolDrawerBody({
  tool,
  sources,
  target,
  inlineAction,
}: {
  tool: ToolCallView;
  sources: SourceView[];
  target?: WorkbenchFocusTarget;
  inlineAction?: ReactNode;
}) {
  const toolSources = useMemo(() => sourcesForTool(tool, sources), [tool, sources]);
  const parsedJson = useMemo(
    () => parseStrictJsonPreview(tool.outputPreview),
    [tool.outputPreview],
  );
  const showMarket =
    target?.kind === 'tool_call' &&
    target.toolCallId === tool.toolCallId &&
    Boolean(target.marketPoint);

  if (tool.toolName === 'bash' && tool.terminal) {
    return (
      <BashTerminalPanel
        terminal={tool.terminal}
        status={tool.status}
        contextLabel={tool.runId.slice(0, 8)}
      />
    );
  }
  const fileResult = fileToolResult(tool.toolName, parsedJson);
  if (fileResult) return fileResult;
  if (tool.toolName === 'image_search') return <ImageSearchResults tool={tool} />;
  if (tool.toolName === 'web_fetch') {
    const failures = parseWebFetchOutcomes(tool.outputPreview).filter(
      (item) => item.status !== 'succeeded',
    );
    if (failures.length || toolSources.length)
      return (
        <>
          {toolSources.length > 0 && <DeskSearchHitList sources={toolSources} />}
          <WebFetchFailureList items={failures} />
        </>
      );
  }
  if (tool.toolName === 'web_search' && toolSources.length > 0) {
    return <DeskSearchHitList sources={toolSources} />;
  }
  if (tool.toolName === 'tool_search' && !parsedJson) {
    return (
      <div className="desk-drawer-inline">
        <p className="desk-drawer-summary">
          {tool.outputPreview || tool.outputSummary || tool.detail || '已完成'}
        </p>
        {inlineAction}
      </div>
    );
  }

  return (
    <>
      {showMarket ? (
        <Suspense fallback={null}>
          <LazyMarketPoint tool={tool} target={target} />
        </Suspense>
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
      ) : tool.outputPreview ? (
        <pre className="execution-detail__output-pre">{tool.outputPreview}</pre>
      ) : (
        <div className="desk-drawer-inline">
          <p className="desk-drawer-summary">
            {tool.outputSummary || tool.detail || tool.inputSummary || '已完成'}
          </p>
          {inlineAction}
        </div>
      )}
    </>
  );
}

function drawerDetailAction(tool: ToolCallView): string | null {
  if (tool.status === 'failed') return '排查详情';
  if (['search_file', 'read_file', 'read_file_lines'].includes(tool.toolName)) return '查看详情';
  if (tool.toolName === 'web_search') return null;
  if (tool.toolName === 'web_fetch') return '查看详情';
  if (tool.toolName === 'bash') return '查看完整终端';
  if (tool.outputRef || tool.outputPreviewTruncated) return '查看详情';
  return null;
}

function ToolAccordionRow({
  tool,
  sources,
  target,
  defaultOpen = false,
  onSelectTool,
}: {
  tool: ToolCallView;
  sources: SourceView[];
  target?: WorkbenchFocusTarget;
  defaultOpen?: boolean;
  onSelectTool: (tool: ToolCallView) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const headline = formatToolHeadline(tool);
  const meta = formatToolRowMeta(tool);
  const detailAction = drawerDetailAction(tool);
  const toolSources = useMemo(() => sourcesForTool(tool, sources), [tool, sources]);
  const parsedJson = useMemo(
    () => parseStrictJsonPreview(tool.outputPreview),
    [tool.outputPreview],
  );
  const isInlineSummary = !(
    (tool.toolName === 'bash' && tool.terminal) ||
    tool.toolName === 'image_search' ||
    (tool.toolName === 'web_fetch' && toolSources.length > 0) ||
    (tool.toolName === 'web_search' && toolSources.length > 0) ||
    Boolean(parsedJson) ||
    (tool.toolName !== 'tool_search' && Boolean(tool.outputPreview))
  );
  const actionButton = detailAction ? (
    <button type="button" className="desk-drawer-link" onClick={() => onSelectTool(tool)}>
      {detailAction}
      <ChevronRight size={13} aria-hidden="true" />
    </button>
  ) : null;

  return (
    <div className="desk-accordion-item">
      <button
        type="button"
        className={`desk-list-row ${open ? 'is-open' : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="desk-list-row__title" title={headline}>
          {headline}
        </span>
        <span
          className={`desk-list-row__meta ${
            meta.tone === 'live' ? 'is-live' : meta.tone === 'fail' ? 'is-fail' : ''
          }`}
        >
          {meta.text}
        </span>
        <span
          className="desk-list-row__chev"
          data-open={open ? 'true' : 'false'}
          aria-hidden="true"
        >
          <ChevronRight size={15} />
        </span>
      </button>
      <DeskDrawerCollapse open={open}>
        <ToolDrawerBody
          tool={tool}
          sources={sources}
          target={target}
          inlineAction={isInlineSummary ? actionButton : undefined}
        />
        {actionButton && !isInlineSummary ? (
          <div className="desk-drawer-foot">{actionButton}</div>
        ) : null}
      </DeskDrawerCollapse>
    </div>
  );
}

function ToolAccordionList({
  tools,
  sources,
  target,
  live,
  defaultVisible = 5,
  moreLabel,
  onSelectTool,
}: {
  tools: ToolCallView[];
  sources: SourceView[];
  target?: WorkbenchFocusTarget;
  live: boolean;
  defaultVisible?: number;
  moreLabel: string;
  onSelectTool: (tool: ToolCallView) => void;
}) {
  const [showAll, setShowAll] = useState(false);

  const visibleTools = useMemo(() => {
    if (showAll || tools.length <= defaultVisible) return tools;
    if (live) {
      return [...tools.slice(0, defaultVisible - 1), tools[tools.length - 1]!];
    }
    return tools.slice(0, defaultVisible);
  }, [defaultVisible, live, showAll, tools]);

  const hasHidden = tools.length > defaultVisible;

  return (
    <>
      <div className="desk-surface-list">
        {visibleTools.map((tool) => (
          <ToolAccordionRow
            key={tool.toolCallId}
            tool={tool}
            sources={sources}
            target={target}
            onSelectTool={onSelectTool}
          />
        ))}
      </div>
      {hasHidden ? (
        <button type="button" className="desk-more-btn" onClick={() => setShowAll((prev) => !prev)}>
          {showAll ? '收起部分结果' : moreLabel}
        </button>
      ) : null}
    </>
  );
}

function CompactSourceList({
  sources,
  defaultVisible = 3,
  defaultExpanded = false,
}: {
  sources: SourceView[];
  defaultVisible?: number;
  defaultExpanded?: boolean;
}) {
  const [showAll, setShowAll] = useState(defaultExpanded);
  useEffect(() => {
    if (defaultExpanded) setShowAll(true);
  }, [defaultExpanded]);
  const visible = showAll ? sources : sources.slice(0, defaultVisible);
  const hasMore = sources.length > defaultVisible;

  return (
    <>
      <div className="desk-surface-list">
        {visible.map((source) =>
          sources.length === 1 && source.kind === 'fetched' && source.passages?.length ? (
            <FetchedArticleAccordionRow key={source.id} source={source} defaultOpen />
          ) : (
            <a
              key={source.id}
              className="desk-src-row"
              href={source.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="desk-list-row__title" title={source.title}>
                {source.title}
              </span>
              <span className="desk-list-row__meta">
                {source.domain}
                {source.used ? ' · 采用' : ''}
              </span>
            </a>
          ),
        )}
      </div>
      {hasMore ? (
        <button type="button" className="desk-more-btn" onClick={() => setShowAll((prev) => !prev)}>
          {showAll ? '收起部分来源' : `查看全部 ${sources.length} 篇来源`}
        </button>
      ) : null}
    </>
  );
}

function FetchedArticleAccordionRow({
  source,
  defaultOpen = false,
}: {
  source: SourceView;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const passages = source.passages ?? [];
  const previewText = passages[0]?.text ?? source.excerpt;

  return (
    <div className="desk-accordion-item">
      <button
        type="button"
        className={`desk-list-row ${open ? 'is-open' : ''}`}
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="desk-list-row__title" title={source.title}>
          {source.title}
        </span>
        <span className="desk-list-row__meta">
          {source.domain}
          {source.used ? ' · 采用' : ''}
        </span>
        <span
          className="desk-list-row__chev"
          data-open={open ? 'true' : 'false'}
          aria-hidden="true"
        >
          <ChevronRight size={15} />
        </span>
      </button>
      <DeskDrawerCollapse open={open}>
        {previewText ? <p className="desk-drawer-summary">{previewText}</p> : null}
        <div className="desk-drawer-foot">
          <span>
            {passages.length ? `提取 ${passages.length} 段原文` : ''}
            {source.cacheStatus === 'hit' ? ' · 缓存命中' : ''}
          </span>
          <a
            className="desk-drawer-link"
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            打开原文
            <ArrowUpRight size={13} aria-hidden="true" />
          </a>
        </div>
      </DeskDrawerCollapse>
    </div>
  );
}

function DeskLogEntryBar({
  label,
  count,
  onOpenLog,
}: {
  label: string;
  count: number;
  onOpenLog: () => void;
}) {
  return (
    <button type="button" className="desk-log-link" onClick={onOpenLog}>
      <span>
        {label} · {count} 次
      </span>
      <ChevronRight size={15} aria-hidden="true" />
    </button>
  );
}

export function GlobalDeskView({
  projection,
  sources = [],
  focusTarget,
  onSelectArtifact,
  onSelectTool,
  onOpenLog,
  renderFallbackTool,
}: {
  projection: WorkspaceDeskProjection;
  sources?: SourceView[];
  focusTarget?: WorkbenchFocusTarget;
  onSelectArtifact?: (id: string) => void;
  onSelectTool: (tool: ToolCallView) => void;
  onOpenLog: (filter?: 'all' | number) => void;
  renderFallbackTool: (tool: ToolCallView) => ReactNode;
}) {
  const {
    runExecutions,
    live,
    runFailed,
    files,
    plan,
    allSources,
    deskTools,
    hasStructuredOutcomes,
  } = projection;
  const sourcesSectionRef = useRef<HTMLElement>(null);
  const focusedSourceId = focusTarget?.kind === 'source' ? focusTarget.sourceId : undefined;

  useEffect(() => {
    if (focusedSourceId && allSources.length > 0) {
      sourcesSectionRef.current?.scrollIntoView?.({ block: 'nearest' });
    }
  }, [focusedSourceId, allSources.length]);

  if (runExecutions.length === 0 && allSources.length === 0 && files.length === 0 && !plan?.total) {
    return (
      <div className="execution-empty workbench-empty-state m-4">
        <span className="workbench-empty-state__title">暂无过程记录</span>
        <span className="workbench-empty-state__hint">
          助手的检索、读取与命令执行会显示在这里。
        </span>
      </div>
    );
  }

  const fallbackTool = !hasStructuredOutcomes ? pickFallbackTool(runExecutions) : undefined;

  return (
    <div className="desk-view">
      {runFailed ? (
        <div className="desk-run-failed">本次任务执行异常，可在下方查看执行记录</div>
      ) : null}

      {plan?.total ? <DeskPlanRow plan={plan} live={live} /> : null}

      {files.length > 0 ? (
        <section className="desk-section" aria-label="交付文件">
          <div className="desk-section__header">
            <span className="desk-section__title">交付文件</span>
            <span className="desk-section__count">{files.length} 份</span>
          </div>
          <div className="desk-surface-list">
            {files.map((artifact) => (
              <DeskDeliverableCard
                key={artifact.artifactId}
                artifact={artifact}
                onSelectArtifact={onSelectArtifact}
              />
            ))}
          </div>
        </section>
      ) : null}

      {deskTools.length > 0 ? (
        <section className="desk-section" aria-label="工具结果">
          <div className="desk-section__header">
            <span className="desk-section__title">工具结果</span>
            <span className="desk-section__count">{deskTools.length} 项</span>
          </div>
          <ToolAccordionList
            tools={deskTools}
            sources={sources}
            target={focusTarget}
            live={live}
            moreLabel={`查看全部 ${deskTools.length} 项结果`}
            onSelectTool={onSelectTool}
          />
        </section>
      ) : null}

      {allSources.length > 0 ? (
        <section ref={sourcesSectionRef} className="desk-section" aria-label="参考来源">
          <div className="desk-section__header">
            <span className="desk-section__title">参考来源</span>
            <span className="desk-section__count">{allSources.length} 篇</span>
          </div>
          <CompactSourceList
            sources={allSources}
            defaultVisible={3}
            defaultExpanded={focusTarget?.kind === 'source'}
          />
        </section>
      ) : null}

      {fallbackTool ? (
        <div className="desk-fallback-detail">{renderFallbackTool(fallbackTool)}</div>
      ) : null}

      {runExecutions.length > 0 ? (
        <DeskLogEntryBar
          label="执行记录"
          count={runExecutions.length}
          onOpenLog={() => onOpenLog('all')}
        />
      ) : null}
    </div>
  );
}

function SearchImage({ url, alt }: { url: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed || !/^\/api\/media\/images\/[\w-]+\.(?:jpe?g|png|webp)$/i.test(url)) {
    return <span className="desk-image-unavailable">图片已失效</span>;
  }
  return (
    <a href={url} target="_blank" rel="noreferrer" title="查看原图">
      <img src={url} alt={alt} loading="lazy" onError={() => setFailed(true)} />
    </a>
  );
}

export function ImageSearchResults({ tool }: { tool: ToolCallView }) {
  if (!tool.imageResults?.length) {
    const missing = tool.status === 'completed' && tool.resultCount;
    return (
      <p className="desk-drawer-summary">
        {missing
          ? `找到 ${tool.resultCount} 张配图，历史记录未保存图片预览`
          : tool.status === 'completed'
            ? '未找到匹配的配图'
            : tool.outputSummary || tool.detail || TOOL_STATUS_COPY[tool.status]}
      </p>
    );
  }
  return (
    <div className="desk-image-grid">
      {tool.imageResults.map((image, index) => (
        <SearchImage
          key={image.url}
          url={image.url}
          alt={image.alt || `${tool.inputSummary} · 配图 ${index + 1}`}
        />
      ))}
    </div>
  );
}

const emptyDesks = [
  ['暂无检索记录', '检索过的关键词和找到的来源'],
  ['暂无阅读记录', '读过的网页'],
  ['暂无计算记录', '处理数据的过程和计算结果'],
  ['暂无创作成果', '创作的内容'],
  ['暂无待交付文件', '收到的待交付文件'],
  ['暂无统筹记录', '整理的计划和任务进度'],
  ['暂无外部工具调用', '调用外部工具的记录'],
] as const;

function EmptyResidentDesk({ id, live }: { id: number; live: boolean }) {
  const [title, description] = emptyDesks[id]!;
  const { preference: { showTown } } = useLandingLandscapePreference();
  if (!showTown) return <div className="desk-empty">{id === 5 && live ? '正在处理任务' : title}</div>;
  return (
    <div className="desk-resident-empty">
      <div className="desk-resident-empty__scene" aria-hidden>
        <ResidentFace id={id} />
      </div>
      <strong>{id === 5 && live ? '小满正在统筹全局' : title}</strong>
      <span>
        {residents[id]![0]}
        {description}会显示在这里
      </span>
    </div>
  );
}

function SearchResidentDesk({
  empty,
  residentTools,
  projection,
}: {
  empty: ReactNode;
  residentTools: ToolCallView[];
  projection: WorkspaceDeskProjection;
}) {
  const [selectedQuery, setSelectedQuery] = useState<string | null>(null);
  const [showAllQueries, setShowAllQueries] = useState(false);

  const searchSources = useMemo(
    () =>
      projection.allSources.filter(
        (s) =>
          s.kind !== 'fetched' || residentTools.some((t) => s.toolCallIds?.includes(t.toolCallId)),
      ),
    [projection.allSources, residentTools],
  );

  const queryItems = useMemo(
    () =>
      projection.searchQueries.map((query) => {
        const matchedTools = residentTools.filter(
          (t) => t.toolName === 'web_search' && t.inputSummary.trim() === query,
        );
        const callIds = new Set(matchedTools.map((t) => t.toolCallId));
        const linkedSources = searchSources.filter((s) =>
          s.toolCallIds?.some((id) => callIds.has(id)),
        );
        let meta: { text: string; tone?: 'live' | 'fail' } | undefined;
        if (matchedTools.some((t) => active(t))) {
          meta = { text: '检索中…', tone: 'live' };
        } else if (matchedTools.length > 0 && matchedTools.every((t) => t.status === 'failed')) {
          meta = { text: '未成功', tone: 'fail' };
        } else if (linkedSources.length > 0) {
          meta = { text: `${linkedSources.length} 条` };
        } else if (matchedTools.some((t) => t.resultCount !== undefined)) {
          const sum = matchedTools.reduce((acc, t) => acc + (t.resultCount ?? 0), 0);
          meta = { text: `${sum} 条` };
        }
        return {
          query,
          linkedSources,
          meta,
          filterable: linkedSources.length > 0 && projection.searchQueries.length > 1,
        };
      }),
    [projection.searchQueries, residentTools, searchSources],
  );

  if (queryItems.length === 0 && searchSources.length === 0) {
    return empty;
  }

  const activeQueryItem = selectedQuery
    ? queryItems.find((item) => item.query === selectedQuery && item.filterable)
    : undefined;
  const displayedSources = activeQueryItem ? activeQueryItem.linkedSources : searchSources;
  const visibleQueries = showAllQueries ? queryItems : queryItems.slice(0, 5);
  const hasMoreQueries = queryItems.length > 5;

  return (
    <>
      {queryItems.length > 0 ? (
        <section className="desk-section" aria-label="检索关键词">
          <div className="desk-section__header">
            <span className="desk-section__title">检索关键词</span>
            <span className="desk-section__count">{queryItems.length} 组</span>
          </div>
          <div className="desk-surface-list">
            {visibleQueries.map((item) => {
              const isSelected = activeQueryItem?.query === item.query;
              const inner = (
                <>
                  <Search
                    size={14}
                    strokeWidth={1.75}
                    className="desk-query-row__icon"
                    aria-hidden="true"
                  />
                  <span className="desk-query-row__text">{item.query}</span>
                  {item.meta ? (
                    <span
                      className={`desk-query-row__meta ${
                        item.meta.tone === 'live'
                          ? 'is-live'
                          : item.meta.tone === 'fail'
                            ? 'is-fail'
                            : ''
                      }`}
                    >
                      {item.meta.text}
                    </span>
                  ) : null}
                </>
              );
              if (item.filterable) {
                return (
                  <button
                    key={item.query}
                    type="button"
                    className={`desk-query-row is-interactive ${isSelected ? 'is-selected' : ''}`}
                    aria-pressed={isSelected}
                    onClick={() =>
                      setSelectedQuery((prev) => (prev === item.query ? null : item.query))
                    }
                  >
                    {inner}
                  </button>
                );
              }
              return (
                <div key={item.query} className="desk-query-row">
                  {inner}
                </div>
              );
            })}
          </div>
          {hasMoreQueries ? (
            <button
              type="button"
              className="desk-more-btn"
              onClick={() => setShowAllQueries((prev) => !prev)}
            >
              {showAllQueries ? '收起部分关键词' : `查看全部 ${queryItems.length} 组关键词`}
            </button>
          ) : null}
        </section>
      ) : null}
      {searchSources.length > 0 ? (
        <section className="desk-section" aria-label="检索来源">
          <div className="desk-section__header">
            <span className="desk-section__title">已发现来源</span>
            <div className="desk-section__actions">
              {activeQueryItem ? (
                <button
                  type="button"
                  className="desk-section__reset"
                  onClick={() => setSelectedQuery(null)}
                >
                  显示全部
                </button>
              ) : null}
              <span className="desk-section__count">
                {activeQueryItem
                  ? `${displayedSources.length} / ${searchSources.length} 条`
                  : `${searchSources.length} 条`}
              </span>
            </div>
          </div>
          <CompactSourceList
            key={activeQueryItem?.query ?? '__all__'}
            sources={displayedSources}
            defaultVisible={8}
          />
        </section>
      ) : null}
    </>
  );
}

export function ResidentDeskView({
  residentId,
  projection,
  sources = [],
  focusTarget,
  onSelectArtifact,
  onDownloadAll,
  onSelectTool,
  onOpenLog,
}: {
  residentId: number;
  projection: WorkspaceDeskProjection;
  sources?: SourceView[];
  focusTarget?: WorkbenchFocusTarget;
  onSelectArtifact?: (id: string) => void;
  onDownloadAll?: () => void;
  onSelectTool: (tool: ToolCallView) => void;
  onOpenLog: (filter?: 'all' | number) => void;
}) {
  const { preference: { showTown } } = useLandingLandscapePreference();
  const residentName = residents[residentId]?.[0] ?? '小满';
  const residentTools = projection.byResident[residentId] ?? [];

  const empty = <EmptyResidentDesk id={residentId} live={projection.live} />;
  function toolSection(title: string, tools: ToolCallView[]) {
    if (!tools.length) return null;
    return (
      <section className="desk-section" aria-label={title}>
        <div className="desk-section__header">
          <span className="desk-section__title">{title}</span>
          <span className="desk-section__count">{tools.length} 项</span>
        </div>
        <ToolAccordionList
          tools={tools}
          sources={sources}
          target={focusTarget}
          live={projection.live}
          moreLabel={`查看全部 ${tools.length} 项调用`}
          onSelectTool={onSelectTool}
        />
      </section>
    );
  }
  let body: ReactNode;

  if (residentId === 0) {
    // 小麦：信息检索（统一极简清单，不混入小悠纯 web_fetch 的已读网页）
    const otherSearches = residentTools.filter(
      (tool) =>
        tool.toolName !== 'image_search' &&
        (tool.toolName !== 'web_search' ||
          !tool.inputSummary.trim() ||
          tool.status !== 'completed'),
    );
    const searches = residentTools.filter((tool) => tool.toolName === 'image_search');
    body = (
      <>
        <SearchResidentDesk
          empty={residentTools.length ? null : empty}
          residentTools={residentTools}
          projection={projection}
        />
        {toolSection('检索记录', otherSearches)}
        {searches.length > 0 && (
          <section className="desk-section" aria-label="配图检索">
            <div className="desk-section__header">
              <span className="desk-section__title">配图检索</span>
              <span className="desk-section__count">{searches.length} 次</span>
            </div>
            {searches.map((tool) => (
              <div key={tool.toolCallId} className="desk-surface-list desk-image-search">
                <button
                  type="button"
                  className="desk-query-row is-interactive"
                  onClick={() => onSelectTool(tool)}
                >
                  <span className="desk-query-row__text">{tool.inputSummary || tool.title}</span>
                  <span className="desk-query-row__meta">{formatToolRowMeta(tool).text}</span>
                  <ChevronRight size={14} />
                </button>
                <ImageSearchResults tool={tool} />
              </div>
            ))}
          </section>
        )}
      </>
    );
  } else if (residentId === 1) {
    const { fetchedSources, failedFetchItems } = projection;
    const reads = residentTools.filter((tool) => {
      if (tool.toolName !== 'web_fetch' || tool.status !== 'completed') return true;
      return (
        !sourcesForTool(tool, fetchedSources).length &&
        !parseWebFetchOutcomes(tool.outputPreview).some((item) => item.status !== 'succeeded')
      );
    });
    body =
      fetchedSources.length || failedFetchItems.length || reads.length ? (
        <>
          {fetchedSources.length > 0 && (
            <section className="desk-section" aria-label="已读网页">
              <div className="desk-section__header">
                <span className="desk-section__title">已读网页</span>
                <span className="desk-section__count">{fetchedSources.length} 篇</span>
              </div>
              <div className="desk-surface-list">
                {fetchedSources.map((source) => (
                  <FetchedArticleAccordionRow
                    key={source.id}
                    source={source}
                    defaultOpen={fetchedSources.length === 1}
                  />
                ))}
              </div>
            </section>
          )}
          <WebFetchFailureList items={failedFetchItems} />
          {toolSection('阅读记录', reads)}
        </>
      ) : (
        empty
      );
  } else if (residentId === 3) {
    const pending = residentTools.filter(active);
    const remaining = residentTools.filter(
      (tool) => !active(tool) && projection.deskTools.includes(tool),
    );
    const producerByArtifact = new Map<string, number>();
    for (const tool of projection.runExecutions) {
      if (tool.artifactId) producerByArtifact.set(tool.artifactId, assignment(tool)[0]);
    }
    const createdFiles = projection.files.filter((artifact) => {
      const producerId = producerByArtifact.get(artifact.artifactId);
      return producerId === 3 || (producerId === undefined && residentTools.length > 0);
    });
    body =
      createdFiles.length || residentTools.length ? (
        <>
          {toolSection('正在处理', pending)}
          {createdFiles.length > 0 && (
            <section className="desk-section" aria-label="创作成果">
              <div className="desk-section__header">
                <span className="desk-section__title">创作成果</span>
                <span className="desk-section__count">{createdFiles.length} 份</span>
              </div>
              <div className="desk-surface-list">
                {createdFiles.map((artifact) => (
                  <DeskDeliverableCard
                    key={artifact.artifactId}
                    artifact={artifact}
                    onSelectArtifact={onSelectArtifact}
                  />
                ))}
              </div>
            </section>
          )}
          {toolSection('创作记录', remaining)}
        </>
      ) : (
        empty
      );
  } else if (residentId === 4) {
    const remaining = residentTools.filter(
      (tool) => !active(tool) && projection.deskTools.includes(tool),
    );
    const producerNameByArtifact = new Map<string, string>();
    for (const tool of projection.runExecutions) {
      if (!tool.artifactId) continue;
      const name = residents[assignment(tool)[0]]?.[0];
      if (name) producerNameByArtifact.set(tool.artifactId, name);
    }
    body =
      projection.files.length || residentTools.length ? (
        <>
          {projection.files.length > 0 && (
            <section className="desk-section" aria-label="交付文件">
              <div className="desk-section__header">
                <span className="desk-section__title">交付文件</span>
                <div className="desk-section__actions">
                  {projection.files.length >= 2 && onDownloadAll ? (
                    <button
                      type="button"
                      className="desk-section__reset"
                      onClick={onDownloadAll}
                    >
                      打包下载
                    </button>
                  ) : null}
                  <span className="desk-section__count">{projection.files.length} 份</span>
                </div>
              </div>
              <div className="desk-surface-list">
                {projection.files.map((artifact) => (
                  <DeskDeliverableCard
                    key={artifact.artifactId}
                    artifact={artifact}
                    producerName={showTown ? producerNameByArtifact.get(artifact.artifactId) : undefined}
                    onSelectArtifact={onSelectArtifact}
                    onDownload={() => void downloadArtifact(artifact.artifactId)}
                  />
                ))}
              </div>
            </section>
          )}
          {toolSection('交付记录', remaining)}
        </>
      ) : (
        empty
      );
  } else {
    const plan = residentId === 5 ? projection.plan : undefined;
    const title = residentId === 2 ? '数据与计算' : residentId === 6 ? '外部工具' : '统筹记录';
    body =
      plan || residentTools.length ? (
        <>
          {plan && <DeskPlanRow plan={plan} live={projection.live} defaultOpen />}
          {toolSection(title, residentTools)}
        </>
      ) : (
        empty
      );
  }

  return (
    <div className="desk-view">
      {body}
      {residentTools.length > 0 ? (
        <DeskLogEntryBar
          label={showTown ? `${residentName}的执行记录` : '执行记录'}
          count={residentTools.length}
          onOpenLog={() => onOpenLog(residentId)}
        />
      ) : null}
    </div>
  );
}
