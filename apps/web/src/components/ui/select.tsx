import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from './dropdown-menu';

export type SelectOption = {
  value: string;
  label: string;
  description?: string;
  disabled?: boolean;
};

const EMPTY_VALUE = '__ui_select_empty__';

export function Select({
  value,
  onValueChange,
  options,
  placeholder,
  disabled,
  id,
  className = '',
  variant = 'default',
  align = 'start',
  leading,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
}: {
  value: string;
  onValueChange: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
  variant?: 'default' | 'row';
  align?: 'start' | 'end';
  leading?: ReactNode;
  'aria-label'?: string;
  'aria-describedby'?: string;
}) {
  const selected = options.find((option) => option.value === value);
  const encodedValue = value === '' ? EMPTY_VALUE : value;
  const hasDescriptions = options.some((option) => Boolean(option.description));

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          id={id}
          role="combobox"
          disabled={disabled}
          aria-label={ariaLabel}
          aria-describedby={ariaDescribedBy}
          className={`ui-select-trigger${variant === 'row' ? ' ui-select-trigger--row' : ''} ${className}`.trim()}
        >
          {variant === 'row' ? (
            <>
              <span className="ui-select-trigger__leading">{leading}</span>
              <span className="ui-select-trigger__trailing">
                <span
                  className={selected ? 'ui-select-trigger__value' : 'ui-select-trigger__placeholder'}
                >
                  {selected?.label ?? placeholder ?? ''}
                </span>
                <ChevronDown size={15} className="ui-select-trigger__icon" aria-hidden="true" />
              </span>
            </>
          ) : (
            <>
              <span
                className={selected ? 'ui-select-trigger__value' : 'ui-select-trigger__placeholder'}
              >
                {selected?.label ?? placeholder ?? ''}
              </span>
              <ChevronDown size={15} className="ui-select-trigger__icon" aria-hidden="true" />
            </>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        className={`ui-select-content${hasDescriptions ? ' ui-select-content--rich' : ''}`}
        align={align}
        sideOffset={6}
      >
        <DropdownMenuRadioGroup
          value={encodedValue}
          onValueChange={(next) => onValueChange(next === EMPTY_VALUE ? '' : next)}
        >
          {options.map((option) => (
            <DropdownMenuRadioItem
              key={option.value || EMPTY_VALUE}
              value={option.value === '' ? EMPTY_VALUE : option.value}
              disabled={option.disabled}
              aria-label={option.description ? option.label : undefined}
            >
              {option.description ? (
                <span className="ui-select-option">
                  <span className="ui-select-option__label">{option.label}</span>
                  <span className="ui-select-option__desc">{option.description}</span>
                </span>
              ) : (
                option.label
              )}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
