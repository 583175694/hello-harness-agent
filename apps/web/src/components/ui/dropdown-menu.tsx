import * as DropdownMenuPrimitive from '@radix-ui/react-dropdown-menu';
import { Check, ChevronRight } from 'lucide-react';
import type { ComponentProps } from 'react';

export const DropdownMenu = DropdownMenuPrimitive.Root;
export const DropdownMenuTrigger = DropdownMenuPrimitive.Trigger;
export const DropdownMenuRadioGroup = DropdownMenuPrimitive.RadioGroup;
export const DropdownMenuSub = DropdownMenuPrimitive.Sub;

export function DropdownMenuContent({
  className = '',
  sideOffset = 8,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        sideOffset={sideOffset}
        collisionPadding={12}
        className={`ui-dropdown-content ${className}`}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  );
}

export function DropdownMenuLabel({
  className = '',
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Label>) {
  return <DropdownMenuPrimitive.Label className={`ui-dropdown-label ${className}`} {...props} />;
}

export function DropdownMenuSeparator({
  className = '',
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator className={`ui-dropdown-separator ${className}`} {...props} />
  );
}

export function DropdownMenuItem({
  className = '',
  inset = false,
  variant = 'default',
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean;
  variant?: 'default' | 'destructive';
}) {
  return (
    <DropdownMenuPrimitive.Item
      className={`ui-dropdown-item${variant === 'destructive' ? ' ui-dropdown-item--destructive' : ''}${inset ? ' ui-dropdown-item--inset' : ''} ${className}`.trim()}
      {...props}
    />
  );
}

export function DropdownMenuRadioItem({
  children,
  className = '',
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.RadioItem>) {
  return (
    <DropdownMenuPrimitive.RadioItem className={`ui-dropdown-radio-item ${className}`} {...props}>
      <span>{children}</span>
      <DropdownMenuPrimitive.ItemIndicator className="ui-dropdown-indicator">
        <Check size={14} />
      </DropdownMenuPrimitive.ItemIndicator>
    </DropdownMenuPrimitive.RadioItem>
  );
}

export function DropdownMenuSubTrigger({
  className = '',
  children,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.SubTrigger>) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      className={`ui-dropdown-item ui-dropdown-sub-trigger ${className}`.trim()}
      {...props}
    >
      {children}
      <ChevronRight size={14} className="ui-dropdown-sub-chevron" aria-hidden="true" />
    </DropdownMenuPrimitive.SubTrigger>
  );
}

export function DropdownMenuSubContent({
  className = '',
  sideOffset = 8,
  ...props
}: ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.SubContent
        sideOffset={sideOffset}
        collisionPadding={12}
        className={`ui-dropdown-content ui-dropdown-sub-content ${className}`.trim()}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  );
}
