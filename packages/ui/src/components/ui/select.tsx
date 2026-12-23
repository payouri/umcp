import { Check, ChevronDown } from 'lucide-react';
import { Select as SelectPrimitive } from 'radix-ui';
import * as React from 'react';
import { cn } from '../../lib/utils.ts';
import { PendingStatus } from './pending-status.tsx';
import { PENDING_DIM } from './pending-style.ts';
import { useResourceControl } from './use-resource-control.ts';

/**
 * A drop-down list, Radix's Select dressed like a field. Inside a
 * `ResourceScope` it ignores changes, and does not open, while the resource is
 * blocked. It takes its disabled look once the action shows as pending.
 * `working` marks the list whose action runs: an indeterminate bar slides
 * along the bottom of its border.
 *
 * The wrapper is always there and the bar is absolute, so nothing around the
 * list moves when the bar comes and goes. With no `value`, `placeholder` shows
 * in the trigger: Radix has no empty option.
 *
 * `id` and `aria-*` go to the trigger, the `combobox` a label points at.
 */
function Select({
  className,
  working = false,
  placeholder,
  children,
  onValueChange,
  value,
  onPointerDown,
  onKeyDown,
  ...props
}: Omit<React.ComponentProps<typeof SelectPrimitive.Trigger>, 'value'> &
  Pick<React.ComponentProps<typeof SelectPrimitive.Root>, 'onValueChange'> & {
    value?: string;
    working?: boolean;
    placeholder?: string;
  }) {
  const { blocked, pending, attrs, guard } = useResourceControl();
  const bar = working && pending;
  const [open, setOpen] = React.useState(false);
  // A list shut by a block stays shut when the block lifts.
  if (blocked && open) setOpen(false);
  return (
    <span className="relative flex w-full">
      <SelectPrimitive.Root
        value={value}
        onValueChange={guard(onValueChange)}
        open={open}
        onOpenChange={(next) => {
          if (!blocked || !next) setOpen(next);
        }}
      >
        <SelectPrimitive.Trigger
          data-slot="select"
          {...attrs}
          className={cn(
            'flex h-(--control-height) w-full items-center justify-between gap-2 rounded-(--radius) border border-(color:--input) bg-transparent px-3 text-left text-sm transition-colors duration-150 outline-none hover:border-(color:--muted-foreground) focus-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-(color:--destructive) data-placeholder:text-(color:--muted-foreground)',
            PENDING_DIM,
            className,
          )}
          onPointerDown={guard(onPointerDown, (event) =>
            event.preventDefault(),
          )}
          onKeyDown={(event) => {
            if (blocked && event.key !== 'Tab') event.preventDefault();
            else onKeyDown?.(event);
          }}
          {...props}
        >
          <SelectPrimitive.Value placeholder={placeholder} />
          <SelectPrimitive.Icon asChild>
            <ChevronDown
              aria-hidden
              className="size-4 shrink-0 text-(color:--muted-foreground)"
            />
          </SelectPrimitive.Icon>
        </SelectPrimitive.Trigger>
        <SelectPrimitive.Portal>
          <SelectPrimitive.Content
            data-slot="select-content"
            position="popper"
            sideOffset={4}
            className="z-50 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) overflow-hidden rounded-(--radius-card) border border-(color:--border) bg-(color:--card) text-(color:--card-foreground) shadow-(--floating-shadow)"
          >
            {/* Radix finds the options through the viewport: without it the
                arrow keys and the typeahead of an open list do nothing. */}
            <SelectPrimitive.Viewport className="p-1">
              {children}
            </SelectPrimitive.Viewport>
          </SelectPrimitive.Content>
        </SelectPrimitive.Portal>
      </SelectPrimitive.Root>
      {bar && (
        <>
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-1 bottom-0 h-0.5 overflow-hidden bg-(color:--muted)"
          >
            <span
              data-slot="select-bar"
              className="block h-full w-2/5 animate-[pending-bar_1s_ease-in-out_infinite] rounded-full bg-(color:--ring) motion-reduce:w-full motion-reduce:animate-none"
            />
          </span>
          <PendingStatus />
        </>
      )}
    </span>
  );
}

/**
 * One option. A disabled one takes `--muted-foreground`, not an opacity, and
 * the chosen one carries a check.
 */
function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        'relative flex min-h-(--control-height-sm) cursor-default items-center rounded-(--radius) py-1 pr-8 pl-2 text-sm outline-none select-none data-disabled:pointer-events-none data-disabled:text-(color:--muted-foreground) data-highlighted:bg-(color:--accent) data-highlighted:text-(color:--accent-foreground)',
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="absolute right-2 flex items-center">
        <Check aria-hidden className="size-4" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

export { Select, SelectItem };
