import { lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ArtifactRef } from '@harness/agent-protocol';
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Circle,
  Link2,
  Loader2,
} from 'lucide-react';
import { MarkdownContent } from '../../../components/markdown-content';
import { JsonViewer } from '../../../components/ui/json-viewer';
import { parseJsonPreviewText } from '../../../lib/parse-json-preview';
import { BashTerminalPanel } from '../elements/bash-terminal-panel';
import type { SourceView, ToolCallView, WorkbenchFocusTarget } from '../model/types';
import {
  formatToolHeadline,
  formatToolRowMeta,
  pickFallbackTool,
  sourcesForTool,
  type WebFetchOutcomeItem,
  type WorkspaceDeskProjection,
  type WorkspacePlanSummary,
} from '../model/workspace-projection';
import { residents } from './town/projection';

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
  onSelectArtifact,
}: {
  artifact: ArtifactRef;
  onSelectArtifact?: (id: string) => void;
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
        <div className="desk-file-row__size">{formatArtifactSize(artifact.size)}</div>
      </div>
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

function isLikelyJsonText(text: string): boolean {
  const trimmed = text.trimStart();
  return trimmed.startsWith('{') || trimmed.startsWith('[');
}

export function WebFetchTextContent({
  text,
  contentType,
}: {
  text: string;
  contentType?: string;
}) {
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

export function SourcesView({ sources: items, compact }: { sources: SourceView[]; compact?: boolean }) {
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

function DeskDrawerCollapse({
  open,
  children,
}: {
  open: boolean;
  children: ReactNode;
}) {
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
  const headline =
    activeStep?.step ?? (live ? '按计划推进中' : '全部计划步骤已完成');
  const statusLabel = live ? '进行中' : '已完成';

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
          <span className={`desk-list-row__meta ${live ? 'is-live' : ''}`}>{statusLabel}</span>
          <span className="desk-list-row__chev" data-open={open ? 'true' : 'false'} aria-hidden="true">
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
                  ) : item.status === 'in_progress' ? (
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
          <a
            className="desk-hit-row"
            href={source.url}
            target="_blank"
            rel="noopener noreferrer"
          >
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
  const parsedJson = useMemo(() => parseStrictJsonPreview(tool.outputPreview), [tool.outputPreview]);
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
  if ((tool.toolName === 'web_fetch' || tool.toolName === 'web_search') && toolSources.length > 0) {
    return <DeskSearchHitList sources={toolSources} />;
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
  if (tool.toolName === 'web_search') return null;
  if (tool.toolName === 'web_fetch') return '查看详情';
  if (tool.toolName === 'bash') return '查看完整终端';
  if (tool.outputRef || tool.outputPreviewTruncated) return '查看完整输出';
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
  const isInlineSummary = !(
    (tool.toolName === 'bash' && tool.terminal) ||
    (tool.toolName === 'web_fetch' && toolSources.length > 0) ||
    (tool.toolName === 'web_search' && toolSources.length > 0) ||
    Boolean(parseStrictJsonPreview(tool.outputPreview)) ||
    Boolean(tool.outputPreview)
  );
  const actionButton = detailAction ? (
    <button
      type="button"
      className="desk-drawer-link"
      onClick={() => onSelectTool(tool)}
    >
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
        <span className="desk-list-row__chev" data-open={open ? 'true' : 'false'} aria-hidden="true">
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
        <button
          type="button"
          className="desk-more-btn"
          onClick={() => setShowAll((prev) => !prev)}
        >
          {showAll ? '收起部分结果' : moreLabel}
        </button>
      ) : null}
    </>
  );
}

function CompactSourceList({
  sources,
  defaultVisible = 3,
}: {
  sources: SourceView[];
  defaultVisible?: number;
}) {
  const [showAll, setShowAll] = useState(false);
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
        <button
          type="button"
          className="desk-more-btn"
          onClick={() => setShowAll((prev) => !prev)}
        >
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
        <span className="desk-list-row__chev" data-open={open ? 'true' : 'false'} aria-hidden="true">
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

  if (
    runExecutions.length === 0 &&
    allSources.length === 0 &&
    files.length === 0 &&
    !plan?.total
  ) {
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
        <section className="desk-section" aria-label="参考来源">
          <div className="desk-section__header">
            <span className="desk-section__title">参考来源</span>
            <span className="desk-section__count">{allSources.length} 篇</span>
          </div>
          <CompactSourceList sources={allSources} defaultVisible={3} />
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

export function ResidentDeskView({
  residentId,
  projection,
  sources = [],
  focusTarget,
  onSelectArtifact,
  onSelectTool,
  onOpenLog,
}: {
  residentId: number;
  projection: WorkspaceDeskProjection;
  sources?: SourceView[];
  focusTarget?: WorkbenchFocusTarget;
  onSelectArtifact?: (id: string) => void;
  onSelectTool: (tool: ToolCallView) => void;
  onOpenLog: (filter?: 'all' | number) => void;
}) {
  const residentName = residents[residentId]?.[0] ?? '小满';
  const residentTools = projection.byResident[residentId] ?? [];

  let body: ReactNode = null;

  if (residentId === 0) {
    // 小麦：信息检索（统一极简清单，不混入小悠纯 web_fetch 的已读网页）
    const searchSources = projection.allSources.filter(
      (s) =>
        s.kind !== 'fetched' ||
        residentTools.some((t) => s.toolCallIds?.includes(t.toolCallId)),
    );
    if (projection.searchQueries.length === 0 && searchSources.length === 0) {
      body = <div className="desk-empty">{residentName}暂未执行检索</div>;
    } else {
      body = (
        <>
          {projection.searchQueries.length > 0 ? (
            <section className="desk-section" aria-label="检索关键词">
              <div className="desk-section__header">
                <span className="desk-section__title">检索关键词</span>
                <span className="desk-section__count">{projection.searchQueries.length} 组</span>
              </div>
              <div className="desk-query-chips">
                {projection.searchQueries.map((query) => (
                  <span key={query} className="desk-query-chip" title={query}>
                    {query}
                  </span>
                ))}
              </div>
            </section>
          ) : null}
          {searchSources.length > 0 ? (
            <section className="desk-section" aria-label="检索来源">
              <div className="desk-section__header">
                <span className="desk-section__title">已发现来源</span>
                <span className="desk-section__count">{searchSources.length} 条</span>
              </div>
              <CompactSourceList sources={searchSources} defaultVisible={8} />
            </section>
          ) : null}
        </>
      );
    }
  } else if (residentId === 1) {
    // 小悠：阅读资料（统一极简可展开列表）
    if (projection.fetchedSources.length === 0) {
      body = <div className="desk-empty">{residentName}暂未阅读资料</div>;
    } else {
      body = (
        <section className="desk-section" aria-label="已读网页">
          <div className="desk-section__header">
            <span className="desk-section__title">已读网页</span>
            <span className="desk-section__count">{projection.fetchedSources.length} 篇</span>
          </div>
          <div className="desk-surface-list">
            {projection.fetchedSources.map((source) => (
              <FetchedArticleAccordionRow
                key={source.id}
                source={source}
                defaultOpen={projection.fetchedSources.length === 1}
              />
            ))}
          </div>
        </section>
      );
    }
  } else if (residentId === 2) {
    // 阿森：数据计算
    if (projection.computeTools.length === 0) {
      body = <div className="desk-empty">{residentName}暂未进行数据计算</div>;
    } else {
      body = (
        <section className="desk-section" aria-label="数据与计算">
          <div className="desk-section__header">
            <span className="desk-section__title">数据与计算</span>
            <span className="desk-section__count">{projection.computeTools.length} 项</span>
          </div>
          <ToolAccordionList
            tools={projection.computeTools}
            sources={sources}
            target={focusTarget}
            live={projection.live}
            moreLabel={`查看全部 ${projection.computeTools.length} 项调用`}
            onSelectTool={onSelectTool}
          />
        </section>
      );
    }
  } else if (residentId === 3 || residentId === 4) {
    // 小葵（创作）/ 阿枫（交付）
    const activeWork = residentTools.filter(
      (t) => t.status === 'running' || t.status === 'pending' || t.status === 'waiting',
    );
    if (projection.files.length === 0 && activeWork.length === 0) {
      body = (
        <div className="desk-empty">
          {residentId === 3 ? '小葵暂未创作内容' : '阿枫暂未收到待交付文件'}
        </div>
      );
    } else {
      body = (
        <>
          {activeWork.length > 0 ? (
            <section className="desk-section" aria-label="正在处理">
              <div className="desk-section__header">
                <span className="desk-section__title">正在处理</span>
              </div>
              <ToolAccordionList
                tools={activeWork}
                sources={sources}
                target={focusTarget}
                live={projection.live}
                moreLabel={`查看全部 ${activeWork.length} 项`}
                onSelectTool={onSelectTool}
              />
            </section>
          ) : null}
          {projection.files.length > 0 ? (
            <section className="desk-section" aria-label="交付文件">
              <div className="desk-section__header">
                <span className="desk-section__title">
                  {residentId === 3 ? '创作成果' : '交付文件'}
                </span>
                <span className="desk-section__count">{projection.files.length} 份</span>
              </div>
              <div className="desk-surface-list">
                {projection.files.map((artifact) => (
                  <DeskDeliverableCard
                    key={artifact.artifactId}
                    artifact={artifact}
                    onSelectArtifact={onSelectArtifact}
                  />
                ))}
              </div>
            </section>
          ) : null}
        </>
      );
    }
  } else if (residentId === 6) {
    // 阿启：外部工具 (MCP)
    if (projection.mcpTools.length === 0) {
      body = <div className="desk-empty">{residentName}暂未调用外部工具</div>;
    } else {
      body = (
        <section className="desk-section" aria-label="外部工具">
          <div className="desk-section__header">
            <span className="desk-section__title">外部工具</span>
            <span className="desk-section__count">{projection.mcpTools.length} 项</span>
          </div>
          <ToolAccordionList
            tools={projection.mcpTools}
            sources={sources}
            target={focusTarget}
            live={projection.live}
            moreLabel={`查看全部 ${projection.mcpTools.length} 项调用`}
            onSelectTool={onSelectTool}
          />
        </section>
      );
    }
  } else {
    // 小满：任务统筹
    if (!projection.plan?.total && projection.leadTools.length === 0) {
      body = (
        <div className="desk-empty">
          {projection.live ? '小满正在统筹全局' : '小满暂未记录统筹事项'}
        </div>
      );
    } else {
      body = (
        <>
          {projection.plan?.total ? (
            <DeskPlanRow plan={projection.plan} live={projection.live} defaultOpen />
          ) : null}
          {projection.leadTools.length > 0 ? (
            <section className="desk-section" aria-label="统筹记录">
              <div className="desk-section__header">
                <span className="desk-section__title">统筹记录</span>
                <span className="desk-section__count">{projection.leadTools.length} 项</span>
              </div>
              <ToolAccordionList
                tools={projection.leadTools}
                sources={sources}
                target={focusTarget}
                live={projection.live}
                moreLabel={`查看全部 ${projection.leadTools.length} 项`}
                onSelectTool={onSelectTool}
              />
            </section>
          ) : null}
        </>
      );
    }
  }

  return (
    <div className="desk-view">
      {body}
      {residentTools.length > 0 ? (
        <DeskLogEntryBar
          label={`${residentName}的执行记录`}
          count={residentTools.length}
          onOpenLog={() => onOpenLog(residentId)}
        />
      ) : null}
    </div>
  );
}
