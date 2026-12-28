import {
  type SkillCatalogItem,
  type SkillCatalogStatus,
  skillCatalogEmptyMessage,
} from './skill-catalog';
import { Box, LoaderCircle } from 'lucide-react';
import type { RefObject } from 'react';

export function ComposerSkillPickerEmpty({
  status,
  query,
}: {
  status: SkillCatalogStatus;
  query?: string;
}) {
  const copy = skillCatalogEmptyMessage(status, query);
  const tone =
    status === 'loading' ? 'loading' : status === 'error' ? 'error' : query?.trim() ? 'nomatch' : 'empty';

  if (status === 'loading') {
    return (
      <div className={`composer-skill-picker-empty composer-skill-picker-empty--${tone}`} role="status">
        <div className="composer-skill-picker-empty__loading">
          <LoaderCircle className="spin composer-skill-picker-empty__spinner" size={16} aria-hidden="true" />
          <span>{copy.title}</span>
        </div>
      </div>
    );
  }

  return (
    <div className={`composer-skill-picker-empty composer-skill-picker-empty--${tone}`} role="status">
      <div className="composer-skill-picker-empty__ghost">
        <span className="composer-quick-panel__skill-mark">
          <Box size={16} strokeWidth={1.75} />
        </span>
        <span className="composer-skill-picker-empty__copy">
          <strong>{copy.title}</strong>
          {copy.detail ? <small>{copy.detail}</small> : null}
        </span>
      </div>
    </div>
  );
}

export function ComposerSkillPickerRow({
  skill,
  active,
  disabled,
  onMouseEnter,
  onMouseDown,
  onClick,
  optionRef,
}: {
  skill: SkillCatalogItem;
  active?: boolean;
  disabled?: boolean;
  onMouseEnter?: () => void;
  onMouseDown?: (event: React.MouseEvent) => void;
  onClick?: () => void;
  optionRef?: (element: HTMLElement | null) => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={active ?? false}
      disabled={disabled}
      className={`composer-quick-panel__row composer-skill-picker-row${active ? ' is-active' : ''}`}
      ref={optionRef}
      onMouseEnter={onMouseEnter}
      onMouseDown={onMouseDown}
      onClick={onClick}
    >
      <span className="composer-quick-panel__skill-mark" aria-hidden="true">
        <Box size={16} strokeWidth={1.75} />
      </span>
      <span className="composer-quick-panel__skill-copy composer-skill-picker-row__copy">
        <strong>{skill.name}</strong>
        {skill.description ? <small>{skill.description}</small> : null}
      </span>
    </button>
  );
}

export function ComposerSkillPickerShell({
  title = '技能',
  listRef,
  children,
  footer,
  placement,
  className = '',
}: {
  title?: string;
  listRef?: RefObject<HTMLDivElement | null>;
  children: React.ReactNode;
  footer?: React.ReactNode;
  placement?: 'top' | 'bottom';
  className?: string;
}) {
  return (
    <div
      className={`composer-quick-panel composer-typeahead-panel composer-skill-picker${className ? ` ${className}` : ''}`}
      data-placement={placement}
      role="listbox"
      aria-label={title}
    >
      <div className="composer-quick-panel__title">{title}</div>
      <div className="composer-quick-panel__list" ref={listRef}>
        {children}
      </div>
      {footer}
    </div>
  );
}
