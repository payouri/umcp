import type * as React from 'react';
import { useResourceScope } from '../../action.tsx';
import { cn } from '../../lib/utils.ts';
import { PendingStatus } from './pending-status.tsx';

/**
 * A native drop-down list. Inside a `ResourceScope` it ignores changes, and
 * does not open, while the resource is blocked. It takes its disabled look
 * once the action shows as pending. `working` marks the list whose action
 * runs: an indeterminate bar slides along the bottom of its border.
 *
 * The wrapper is always there and the bar is absolute, so nothing around the
 * list moves when the bar comes and goes.
 */
function Select({
  className,
  working = false,
  onChange,
  onMouseDown,
  onKeyDown,
  ...props
}: Omit<React.ComponentProps<'select'>, 'multiple' | 'size'> & {
  working?: boolean;
}) {
  const { blocked, pending } = useResourceScope();
  const bar = working && pending;
  return (
    <span className="relative flex w-full">
      <select
        data-slot="select"
        data-pending={pending ? '' : undefined}
        aria-disabled={blocked ? true : undefined}
        className={cn(
          'h-(--control-height) w-full rounded-(--radius) border border-(color:--input) bg-transparent px-3 text-sm transition-colors duration-150 outline-none hover:border-(color:--muted-foreground) focus-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-(color:--destructive)',
          'data-pending:opacity-50',
          className,
        )}
        onChange={(event) => {
          if (blocked) return;
          onChange?.(event);
        }}
        onMouseDown={(event) => {
          if (blocked) event.preventDefault();
          else onMouseDown?.(event);
        }}
        onKeyDown={(event) => {
          if (blocked && event.key !== 'Tab') event.preventDefault();
          else onKeyDown?.(event);
        }}
        {...props}
      />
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

export { Select };
