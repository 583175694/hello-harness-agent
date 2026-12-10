import { Check, Palette, X } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import {
  PPT_THEME_CARDS,
  PPT_THEME_CATEGORIES,
  type PptStyleId,
  type PptThemeCategory,
} from '../config/ppt-themes';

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
  const [activeCategory, setActiveCategory] = useState<PptThemeCategory>('全部');

  const visibleCards = useMemo(() => {
    if (activeCategory === '全部') return PPT_THEME_CARDS;
    return PPT_THEME_CARDS.filter(
      (item) => item.id === 'freestyle' || item.tag === activeCategory,
    );
  }, [activeCategory]);

  const headerNode = (
    <div className="ppt-gallery__header">
      <div className="ppt-gallery__tabs" role="tablist" aria-label="模板分类">
        {PPT_THEME_CATEGORIES.map((category) => {
          const active = activeCategory === category;
          return (
            <button
              key={category}
              type="button"
              role="tab"
              aria-selected={active}
              className={`ppt-gallery__tab${active ? ' is-active' : ''}`}
              onClick={() => setActiveCategory(category)}
            >
              {category}
            </button>
          );
        })}
      </div>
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
        {visibleCards.map((item) => {
          const selected = selectedStyleId === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={selected}
              className={`ppt-theme-card${selected ? ' is-selected' : ''}`}
              onClick={() => onSelect(item.id)}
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
                  <span className="ppt-theme-card__check" aria-hidden="true">
                    <Check size={12} strokeWidth={2.5} />
                  </span>
                ) : null}
              </div>
              <div className="ppt-theme-card__meta">
                <span className="ppt-theme-card__name">{item.name}</span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
