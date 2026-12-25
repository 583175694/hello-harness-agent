import { lazy, Suspense, useMemo, useState, type ReactNode } from 'react';
import type { ArtifactRef } from '@harness/agent-protocol';
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Circle,
  FileCode2,
  FileText,
  Globe,
  Image as ImageIcon,
  Link2,
  ListChecks,
  Loader2,
  Presentation,
  Table2,
} from 'lucide-react';
import { MarkdownContent } from '../../../components/markdown-content';
import { JsonViewer } from '../../../components/ui/json-viewer';
import { parseJsonPreviewText } from '../../../lib/parse-json-preview';
import { BashTerminalPanel } from '../elements/bash-terminal-panel';
import type { SourceView, ToolCallView, WorkbenchFocusTarget } from '../model/types';
import {
  formatToolSourceMeta,
  pickFallbackTool,
  type WebFetchOutcomeItem,
  type WorkspaceDeskProjection,
  type WorkspacePlanSummary,
} from '../model/workspace-projection';
import { assignment, residents } from './town/projection';
import { extractStructuredData, StructuredDataView } from './structured-data-view';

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

function DeliverableIcon({ fileKind }: { fileKind: ArtifactRef['fileKind'] }) {
  switch (fileKind) {
    case 'pptx':
      return <Presentation size={16} aria-hidden="true" />;
    case 'xlsx':
      return <Table2 size={16} aria-hidden="true" />;
    case 'image':
      return <ImageIcon size={16} aria-hidden="true" />;
    case 'html':
      return <Globe size={16} aria-hidden="true" />;
    case 'json':
    case 'csv':
      return <FileCode2 size={16} aria-hidden="true" />;
    default:
      return <FileText size={16} aria-hidden="true" />;
  }
}

export function DeskDeliverableCard({
  artifact,
  onSelectArtifact,
}: {
  artifact: ArtifactRef;
  onSelectArtifact?: (id: string) => void;
}) {
  return (
    <div className="desk-file-card">
      <div className="desk-file-card__icon">
        <DeliverableIcon fileKind={artifact.fileKind} />
      </div>
      <div className="desk-file-card__info">
        <div className="desk-file-card__name" title={artifact.fileName}>
          {artifact.fileName}
        </div>
        <div className="desk-file-card__meta">
          <span>{artifact.fileKind.toUpperCase()}</span>
          <span>{formatArtifactSize(artifact.size)}</span>
        </div>
      </div>
      {onSelectArtifact ? (
        <button
          type="button"
          className="desk-file-card__action"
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
                {source.used ? <span className="desk-badge desk-badge--accent">回答采用</span> : null}
              </a>
              {source.domain && source.domain !== source.title ? (
                <div className="desk-source-domain">{source.domain}</div>
              ) : null}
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

function DeskPlanChecklist({
  plan,
  collapsible = false,
}: {
  plan: WorkspacePlanSummary;
  collapsible?: boolean;
}) {
  const list = (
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
  );

  if (collapsible) {
    return (
      <details className="desk-plan-disclosure">
        <summary className="desk-section__header">
          <span className="desk-section__title">
            <ListChecks size={14} aria-hidden="true" />
            任务计划
          </span>
          <span className="desk-section__count">
            已完成 {plan.completed}/{plan.total}
          </span>
        </summary>
        {list}
      </details>
    );
  }

  return (
    <section className="desk-section" aria-label="任务计划">
      <div className="desk-section__header">
        <span className="desk-section__title">
          <ListChecks size={14} aria-hidden="true" />
          任务计划
        </span>
        <span className="desk-section__count">
          {plan.completed}/{plan.total}
        </span>
      </div>
      {list}
    </section>
  );
}

function ComputeToolCard({
  tool,
  target,
  defaultOpen,
  onSelectTool,
}: {
  tool: ToolCallView;
  target?: WorkbenchFocusTarget;
  defaultOpen: boolean;
  onSelectTool: (tool: ToolCallView) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const structured = useMemo(() => extractStructuredData(tool.outputPreview), [tool.outputPreview]);
  const hasMarket =
    target?.kind === 'tool_call' && target.toolCallId === tool.toolCallId && Boolean(target.marketPoint);

  return (
    <article className="desk-data-card" data-open={open ? 'true' : 'false'}>
      <div className="desk-data-card__header">
        <button
          type="button"
          className="desk-data-card__toggle"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span
            className="desk-data-card__chevron"
            data-open={open ? 'true' : 'false'}
            aria-hidden="true"
          >
            <ChevronRight size={14} />
          </span>
          <span className="desk-data-card__title-group">
            <span className="desk-data-card__title-text">{tool.title}</span>
            {tool.inputSummary ? (
              <span className="desk-data-card__sub" title={tool.inputSummary}>
                {tool.inputSummary}
              </span>
            ) : null}
          </span>
        </button>
        <div className="desk-data-card__meta">
          <span className={`execution-status execution-status--${tool.status}`}>
            {TOOL_STATUS_COPY[tool.status] ?? tool.status}
          </span>
          {tool.status !== 'running' && tool.elapsed ? (
            <span className="desk-compact-row__meta">{tool.elapsed}</span>
          ) : null}
          <button
            type="button"
            className="desk-data-card__detail-btn"
            onClick={() => onSelectTool(tool)}
          >
            详情
          </button>
        </div>
      </div>

      {open ? (
        <div className="desk-data-card__body">
          {hasMarket ? (
            <Suspense fallback={null}>
              <LazyMarketPoint tool={tool} target={target} />
            </Suspense>
          ) : null}

          {tool.toolName === 'bash' && tool.terminal ? (
            <BashTerminalPanel
              terminal={tool.terminal}
              status={tool.status}
              contextLabel={tool.runId.slice(0, 8)}
            />
          ) : structured ? (
            <StructuredDataView
              data={structured}
              truncated={tool.outputPreviewTruncated}
              defaultRowLimit={5}
              compact
            />
          ) : (
            <p className="desk-data-card__summary">
              {tool.outputSummary || tool.detail || tool.inputSummary || '已完成'}
            </p>
          )}
        </div>
      ) : null}
    </article>
  );
}

function DeskLogEntryBar({
  label,
  count,
  durationLabel,
  onOpenLog,
}: {
  label: string;
  count: number;
  durationLabel?: string;
  onOpenLog: () => void;
}) {
  return (
    <div className="desk-log-footer">
      <button type="button" className="desk-log-trigger" onClick={onOpenLog}>
        <span className="desk-log-trigger__main">
          <span>{label}</span>
          <span className="desk-log-trigger__meta">· {count} 次</span>
          {durationLabel ? <span className="desk-log-trigger__meta">· {durationLabel}</span> : null}
        </span>
        <ChevronRight size={15} aria-hidden="true" />
      </button>
    </div>
  );
}

export function GlobalDeskView({
  projection,
  focusTarget,
  onSelectArtifact,
  onSelectTool,
  onOpenLog,
  renderFallbackTool,
}: {
  projection: WorkspaceDeskProjection;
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
    fetchedSources,
    computeTools,
    mcpTools,
    totalDurationLabel,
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

  const recentSources = allSources.slice(0, 6);
  const hasMoreSources = allSources.length > recentSources.length;

  const fallbackTool = !hasStructuredOutcomes ? pickFallbackTool(runExecutions) : undefined;

  return (
    <div className="desk-view">
      {runFailed ? (
        <div className="desk-run-failed">本次任务执行异常，可在下方查看执行记录</div>
      ) : null}

      {plan?.total ? <DeskPlanChecklist plan={plan} collapsible={!live} /> : null}

      {files.length > 0 ? (
        <section className="desk-section" aria-label="交付文件">
          <div className="desk-section__header">
            <span className="desk-section__title">交付文件</span>
            <span className="desk-section__count">{files.length} 份</span>
          </div>
          <div className="desk-file-list">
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

      {computeTools.length > 0 ? (
        <section className="desk-section" aria-label="数据与计算">
          <div className="desk-section__header">
            <span className="desk-section__title">数据与计算</span>
            <span className="desk-section__count">{computeTools.length} 组</span>
          </div>
          <div className="desk-data-list">
            {computeTools.map((tool) => (
              <ComputeToolCard
                key={tool.toolCallId}
                tool={tool}
                target={focusTarget}
                defaultOpen={computeTools.length === 1}
                onSelectTool={onSelectTool}
              />
            ))}
          </div>
        </section>
      ) : null}

      {mcpTools.length > 0 ? (
        <section className="desk-section" aria-label="外部工具">
          <div className="desk-section__header">
            <span className="desk-section__title">外部工具</span>
            <span className="desk-section__count">{mcpTools.length} 组</span>
          </div>
          <div className="desk-data-list">
            {mcpTools.map((tool) => (
              <ComputeToolCard
                key={tool.toolCallId}
                tool={tool}
                target={focusTarget}
                defaultOpen={mcpTools.length === 1}
                onSelectTool={onSelectTool}
              />
            ))}
          </div>
        </section>
      ) : null}

      {allSources.length > 0 ? (
        <section className="desk-section" aria-label="参考资料">
          <div className="desk-section__header">
            <span className="desk-section__title">参考依据</span>
            <span className="desk-section__count">
              {fetchedSources.length > 0
                ? `${fetchedSources.length} 篇已读 · ${allSources.length} 条来源`
                : `${allSources.length} 条来源`}
            </span>
          </div>
          <SourcesView sources={recentSources} compact />
          {hasMoreSources ? (
            <details className="desk-more-sources">
              <summary>展开全部 {allSources.length} 条来源</summary>
              <SourcesView sources={allSources.slice(recentSources.length)} compact />
            </details>
          ) : null}
        </section>
      ) : null}

      {fallbackTool ? (
        <div className="desk-fallback-detail">{renderFallbackTool(fallbackTool)}</div>
      ) : null}

      {runExecutions.length > 0 ? (
        <DeskLogEntryBar
          label="执行记录"
          count={runExecutions.length}
          durationLabel={totalDurationLabel}
          onOpenLog={() => onOpenLog('all')}
        />
      ) : null}
    </div>
  );
}

export function ResidentDeskView({
  residentId,
  projection,
  focusTarget,
  onSelectArtifact,
  onSelectTool,
  onOpenLog,
}: {
  residentId: number;
  projection: WorkspaceDeskProjection;
  focusTarget?: WorkbenchFocusTarget;
  onSelectArtifact?: (id: string) => void;
  onSelectTool: (tool: ToolCallView) => void;
  onOpenLog: (filter?: 'all' | number) => void;
}) {
  const residentName = residents[residentId]?.[0] ?? '小满';
  const residentTools = projection.byResident[residentId] ?? [];

  let body: ReactNode = null;

  if (residentId === 0) {
    // 小麦：信息检索（仅展示搜索线索或小麦自身工具产出的来源，不混入小悠纯 web_fetch 的已读网页）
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
              <SourcesView sources={searchSources} compact />
            </section>
          ) : null}
        </>
      );
    }
  } else if (residentId === 1) {
    // 小悠：阅读资料
    if (projection.fetchedSources.length === 0) {
      body = <div className="desk-empty">{residentName}暂未阅读资料</div>;
    } else {
      body = (
        <section className="desk-section" aria-label="已读网页">
          <div className="desk-section__header">
            <span className="desk-section__title">已读网页</span>
            <span className="desk-section__count">{projection.fetchedSources.length} 篇</span>
          </div>
          <div className="web-fetch-view__list">
            {projection.fetchedSources.map((source) => (
              <WebFetchSourceCard key={source.id} source={source} />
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
            <span className="desk-section__count">{projection.computeTools.length} 组</span>
          </div>
          <div className="desk-data-list">
            {projection.computeTools.map((tool) => (
              <ComputeToolCard
                key={tool.toolCallId}
                tool={tool}
                target={focusTarget}
                defaultOpen={projection.computeTools.length === 1}
                onSelectTool={onSelectTool}
              />
            ))}
          </div>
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
              <div className="desk-live-list">
                {activeWork.map((tool) => (
                  <button
                    type="button"
                    key={tool.toolCallId}
                    className="desk-live-card"
                    onClick={() => onSelectTool(tool)}
                  >
                    <ResidentFace id={residentId} />
                    <div className="desk-live-card__copy">
                      <span className="desk-live-card__title">{tool.title}</span>
                    </div>
                    <span className="execution-status execution-status--running">
                      {TOOL_STATUS_COPY[tool.status] ?? '执行中'}
                    </span>
                  </button>
                ))}
              </div>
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
              <div className="desk-file-list">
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
            <span className="desk-section__count">{projection.mcpTools.length} 组</span>
          </div>
          <div className="desk-data-list">
            {projection.mcpTools.map((tool) => (
              <ComputeToolCard
                key={tool.toolCallId}
                tool={tool}
                target={focusTarget}
                defaultOpen={projection.mcpTools.length === 1}
                onSelectTool={onSelectTool}
              />
            ))}
          </div>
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
          {projection.plan?.total ? <DeskPlanChecklist plan={projection.plan} /> : null}
          {projection.leadTools.length > 0 ? (
            <section className="desk-section" aria-label="统筹记录">
              <div className="desk-section__header">
                <span className="desk-section__title">统筹记录</span>
                <span className="desk-section__count">{projection.leadTools.length} 项</span>
              </div>
              <div className="desk-data-list">
                {projection.leadTools.map((tool) => (
                  <button
                    type="button"
                    key={tool.toolCallId}
                    className="desk-compact-row"
                    onClick={() => onSelectTool(tool)}
                  >
                    <span className="desk-compact-row__title">{tool.title}</span>
                    <span className={`execution-status execution-status--${tool.status}`}>
                      {TOOL_STATUS_COPY[tool.status] ?? tool.status}
                    </span>
                    <span className="desk-compact-row__meta">{tool.elapsed}</span>
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                ))}
              </div>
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
