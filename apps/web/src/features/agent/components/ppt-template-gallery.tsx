import { PptTemplatePreview } from './ppt-template-preview';
import { Check, Palette, X } from 'lucide-react';
import { useState, type CSSProperties, type ReactNode } from 'react';
import { PPT_THEME_CARDS, type PptStyleId, type PptThemeCardItem } from '../config/ppt-themes';

export function PptTemplateGallery({
  selectedStyleId,
  onSelect,
  onClose,
  compact = false,
  composerSlot,
}: {
  selectedStyleId: PptStyleId;
  onSelect: (styleId: PptStyleId) => void;
  onClose?: () => void;
  compact?: boolean;
  composerSlot?: ReactNode;
}) {
  const [preview, setPreview] = useState<{
    item: PptThemeCardItem & { id: Exclude<PptStyleId, 'freestyle'> };
    trigger: HTMLButtonElement;
  } | null>(null);
  const headerNode = (
    <div className="ppt-gallery__header">
      <span>选择模板</span>
      {onClose ? (
        <button
          type="button"
          className="ppt-gallery__close"
          aria-label="关闭模板选择"
          title="关闭模板选择"
          onClick={onClose}
        >
          <X size={14} strokeWidth={1.75} aria-hidden="true" />
          <span>收起</span>
        </button>
      ) : null}
    </div>
  );

  return (
    <section
      className={`ppt-gallery${compact ? ' ppt-gallery--compact' : ''}${composerSlot ? ' ppt-gallery--landing' : ''}`}
      role="region"
      aria-label="PPT 模板选择"
    >
      {composerSlot ? (
        <div className="ppt-gallery__sticky-head">
          {composerSlot}
          {headerNode}
        </div>
      ) : (
        headerNode
      )}

      <div className="ppt-gallery__grid">
        {PPT_THEME_CARDS.map((item, index) => {
          const selected = selectedStyleId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              style={{ '--card-index': Math.min(index, 8) } as CSSProperties}
              aria-pressed={selected}
              className={`ppt-theme-card${selected ? ' is-selected' : ''}`}
              aria-haspopup={item.id === 'freestyle' ? undefined : 'dialog'}
              onClick={(e) => {
                if (item.id === 'freestyle') onSelect(item.id);
                else setPreview({ item: { ...item, id: item.id }, trigger: e.currentTarget });
              }}
            >
              <div className="ppt-theme-card__preview">
                {item.previewUrl ? (
                  <img
                    className="ppt-theme-card__thumb"
                    src={item.previewUrl}
                    alt={item.name}
                    loading="lazy"
                  />
                ) : (
                  <div className="ppt-theme-card__freestyle">
                    <span className="ppt-theme-card__freestyle-pill">
                      <Palette size={13} aria-hidden="true" />
                      <span>自由风格</span>
                    </span>
                  </div>
                )}
                {selected ? (
                  <div className="ppt-theme-card__selected-overlay" aria-hidden="true">
                    <span className="ppt-theme-card__selected-badge">
                      <span className="ppt-theme-card__selected-icon">
                        <Check size={12} strokeWidth={2.6} />
                      </span>
                      <span>已选择</span>
                    </span>
                  </div>
                ) : null}
              </div>
              <div className="ppt-theme-card__meta">
                <span className="ppt-theme-card__name">{item.name}</span>
              </div>
            </button>
          );
        })}
      </div>
      {preview && (
        <PptTemplatePreview
          {...preview}
          onClose={() => setPreview(null)}
          onApply={() => {
            setPreview(null);
            onSelect(preview.item.id);
          }}
        />
      )}
    </section>
  );
}
