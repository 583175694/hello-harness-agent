import { useMemo } from 'react';

import {
  pickPreviewDomains,
  sourceMonogram,
  type MessageSourceItem,
} from '../model/message-sources';
import type { WorkbenchFocusTarget } from '../model/types';

function SourceFavicon({ source }: { source: MessageSourceItem }) {
  const { letter, toneIndex } = sourceMonogram(source.domain, source.title);
  return (
    <span
      className="message-sources-favicon message-sources-favicon--fallback"
      data-tone={toneIndex}
      aria-hidden="true"
    >
      {letter}
    </span>
  );
}

type MessageSourcesControlProps = {
  sources: MessageSourceItem[];
  runId: string;
  onFocusWorkbench: (target: WorkbenchFocusTarget) => void;
};

export function MessageSourcesControl({
  sources,
  runId,
  onFocusWorkbench,
}: MessageSourcesControlProps) {
  const previewSources = useMemo(() => pickPreviewDomains(sources, 3), [sources]);

  if (!sources.length) return null;

  return (
    <>
      <span className="message-actions__divider" aria-hidden="true" />
      <button
        type="button"
        className="message-sources-trigger"
        aria-label={`在工作台查看 ${sources.length} 条参考来源`}
        title={`在工作台查看 ${sources.length} 条参考来源`}
        onClick={() =>
          onFocusWorkbench({
            kind: 'source',
            runId,
            sourceId: sources[0]!.id,
          })
        }
      >
        <span className="message-sources-trigger__favicons" aria-hidden="true">
          {previewSources.map((source) => (
            <SourceFavicon key={source.domain + source.id} source={source} />
          ))}
        </span>
        <span className="message-sources-trigger__label">参考来源</span>
      </button>
    </>
  );
}
