import { extractMarkdownHeadings } from './document-preview-utils';
import { ListTree } from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { MarkdownContent } from '../../../components/markdown-content';
import { AGENT_UI_COPY } from '../config/ui.constants';

type DeliverableMarkdownPanelProps = {
  content: string;
  /** docx / pdf / xlsx：展示与下载文件版式可能不一致的说明 */
  showFormatNotice: boolean;
  className?: string;
};

/** Workbench / 附件弹框共用的交付物 Markdown 预览壳层。 */
export function DeliverableMarkdownPanel({
  content,
  showFormatNotice,
  className,
}: DeliverableMarkdownPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [tocOpen, setTocOpen] = useState(false);
  const headings = useMemo(() => extractMarkdownHeadings(content), [content]);
  const showToc = headings.length >= 3;

  useEffect(() => {
    setTocOpen(false);
  }, [content]);

  const scrollToHeading = (headingIndex: number) => {
    const root = panelRef.current;
    if (!root) return;
    const domHeadings = root.querySelectorAll('h1, h2, h3');
    const target = domHeadings[headingIndex];
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    setTocOpen(false);
  };

  const panelClassName = [
    'deliverables-preview-panel',
    'deliverables-preview-panel--markdown',
    showFormatNotice ? 'deliverables-preview-panel--document' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const tocNode = showToc ? (
    <div className="deliverable-toc">
      <button
        type="button"
        className="deliverable-toc__trigger"
        aria-expanded={tocOpen}
        aria-label={`文档目录，共 ${headings.length} 节`}
        onClick={() => setTocOpen((open) => !open)}
      >
        <ListTree size={14} aria-hidden="true" />
        <span>目录 · {headings.length} 节</span>
      </button>
      {tocOpen ? (
        <nav className="deliverable-toc__popover" aria-label="文档目录">
          {headings.map((heading) => (
            <button
              key={`${heading.index}-${heading.text}`}
              type="button"
              className={`deliverable-toc__item deliverable-toc__item--h${heading.level}`}
              onClick={() => scrollToHeading(heading.index)}
            >
              {heading.text}
            </button>
          ))}
        </nav>
      ) : null}
    </div>
  ) : null;

  if (showFormatNotice) {
    return (
      <div ref={panelRef} className={panelClassName}>
        {tocNode}
        <aside className="deliverable-preview-format-notice" role="note">
          {AGENT_UI_COPY.deliverableBinaryFormatPreviewNotice}
        </aside>
        <div className="deliverable-preview-markdown-body">
          <MarkdownContent variant="report">{content}</MarkdownContent>
        </div>
      </div>
    );
  }

  return (
    <div ref={panelRef} className={panelClassName}>
      {tocNode}
      <MarkdownContent variant="report">{content}</MarkdownContent>
    </div>
  );
}

export function DeliverablePreviewSkeleton({ overlay }: { overlay?: boolean }) {
  return (
    <div
      className={`deliverables-preview-panel deliverables-preview-panel--skeleton ${overlay ? 'deliverables-preview-panel--skeleton-overlay' : ''}`}
      aria-busy="true"
      aria-label="正在加载预览"
    >
      <div className="deliverable-preview-skeleton">
        <div className="deliverable-preview-skeleton__heading" />
        <div className="deliverable-preview-skeleton__subheading" />
        <div className="deliverable-preview-skeleton__paragraph">
          <div className="deliverable-preview-skeleton__line" />
          <div className="deliverable-preview-skeleton__line" />
          <div className="deliverable-preview-skeleton__line" />
          <div className="deliverable-preview-skeleton__line deliverable-preview-skeleton__line--short" />
        </div>
        <div className="deliverable-preview-skeleton__heading deliverable-preview-skeleton__heading--section" />
        <div className="deliverable-preview-skeleton__paragraph">
          <div className="deliverable-preview-skeleton__line" />
          <div className="deliverable-preview-skeleton__line" />
          <div className="deliverable-preview-skeleton__line deliverable-preview-skeleton__line--medium" />
          <div className="deliverable-preview-skeleton__line deliverable-preview-skeleton__line--short" />
        </div>
        <div className="deliverable-preview-skeleton__paragraph deliverable-preview-skeleton__paragraph--fade">
          <div className="deliverable-preview-skeleton__line" />
          <div className="deliverable-preview-skeleton__line deliverable-preview-skeleton__line--medium" />
        </div>
      </div>
    </div>
  );
}

type HtmlPreviewPanelProps = {
  previewKey: string;
  fileName: string;
  previewUrl: string;
  errorHint?: string;
  errorActions?: ReactNode;
  className?: string;
};

/** Workbench / 附件弹框共用的 HTML iframe 预览壳层。 */
export const HtmlPreviewPanel = memo(
  function HtmlPreviewPanel({
    previewKey,
    fileName,
    previewUrl,
    errorHint,
    errorActions,
    className,
  }: HtmlPreviewPanelProps) {
    const [frameState, setFrameState] = useState<'loading' | 'ready' | 'error'>('loading');

    useEffect(() => {
      setFrameState('loading');
    }, [previewKey, previewUrl]);

    const panelClassName = ['deliverables-preview-panel', 'deliverables-preview-panel--iframe', className]
      .filter(Boolean)
      .join(' ');

    return (
      <div className={panelClassName}>
        {frameState === 'loading' ? <DeliverablePreviewSkeleton overlay /> : null}
        {frameState === 'error' ? (
          <div className="deliverables-preview-panel deliverables-preview-panel--error" role="alert">
            <strong>网页预览加载失败</strong>
            <span>{errorHint ?? `请使用「在新窗口打开」查看 ${fileName}。`}</span>
            {errorActions}
          </div>
        ) : null}
        <iframe
          key={previewKey}
          className={`deliverables-preview-frame ${frameState === 'ready' ? 'is-ready' : ''}`}
          title={`预览 ${fileName}`}
          src={previewUrl}
          sandbox="allow-scripts allow-same-origin allow-popups"
          onLoad={() => setFrameState('ready')}
          onError={() => setFrameState('error')}
        />
      </div>
    );
  },
  (prev, next) =>
    prev.previewUrl === next.previewUrl &&
    prev.previewKey === next.previewKey &&
    prev.fileName === next.fileName &&
    prev.errorHint === next.errorHint &&
    prev.className === next.className,
);
