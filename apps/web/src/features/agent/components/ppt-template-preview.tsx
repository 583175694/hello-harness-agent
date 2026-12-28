import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  Dialog,
  DialogAction,
  DialogCancel,
  DialogContent,
  DialogTitle,
} from '../../../components/ui/dialog';
import counts from '../config/ppt-preview-counts.json';
import { pptSlideUrl, type PptThemeCardItem } from '../config/ppt-themes';

export function PptTemplatePreview({
  item,
  onClose,
  onApply,
  trigger,
}: {
  item: PptThemeCardItem & { id: keyof typeof counts };
  onClose: () => void;
  onApply: () => void;
  trigger: HTMLButtonElement;
}) {
  const [page, setPage] = useState(1);
  const current = useRef<HTMLButtonElement>(null);
  const total = counts[item.id];
  const url = (n: number) => pptSlideUrl(item.id, n);
  useEffect(() => {
    current.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [page]);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        variant="ppt"
        className="ppt-preview"
        aria-describedby={undefined}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          trigger.focus({ preventScroll: true });
        }}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return;
          const next: Record<string, number> = {
            ArrowLeft: page - 1,
            ArrowUp: page - 1,
            ArrowRight: page + 1,
            ArrowDown: page + 1,
            Home: 1,
            End: total,
          };
          const n = next[e.key];
          if (typeof n === 'number') {
            e.preventDefault();
            e.stopPropagation();
            setPage(Math.min(total, Math.max(1, n)));
            if (current.current?.contains(e.target as Node))
              requestAnimationFrame(() => current.current?.focus({ preventScroll: true }));
          }
        }}
      >
        <DialogTitle>{item.name}</DialogTitle>
        <div className="ppt-preview__body">
          <div className="ppt-preview__rail" role="group" aria-label="幻灯片缩略图">
            {Array.from({ length: total }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                aria-label={`预览第 ${n} 页`}
                aria-current={page === n ? 'page' : undefined}
                ref={page === n ? current : null}
                tabIndex={page === n ? 0 : -1}
                onClick={() => setPage(n)}
              >
                <img src={url(n)} alt="" loading="lazy" />
              </button>
            ))}
          </div>
          <div className="ppt-preview__stage">
            <img key={page} src={url(page)} alt={`${item.name}，第 ${page} 页`} />
          </div>
          <div className="ppt-preview__controls">
            <button
              type="button"
              aria-label="上一页"
              disabled={page === 1}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft size={17} />
            </button>
            <span aria-live="polite">
              {page} / {total}
            </span>
            <button
              type="button"
              aria-label="下一页"
              disabled={page === total}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight size={17} />
            </button>
            <DialogCancel type="button">取消</DialogCancel>
            <DialogAction type="button" onClick={onApply}>
              使用此模板
            </DialogAction>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
