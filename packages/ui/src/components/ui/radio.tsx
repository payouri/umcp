import type * as React from 'react';
import { useResourceScope } from '../../action.tsx';
import { cn } from '../../lib/utils.ts';

/**
 * A native radio button. Inside a `ResourceScope` it ignores changes while the
 * resource is blocked and takes its disabled look once the action shows as
 * pending, like `Checkbox`.
 */
function Radio({
  className,
  onChange,
  ...props
}: Omit<React.ComponentProps<'input'>, 'type'>) {
  const { blocked, pending } = useResourceScope();
  return (
    <input
      type="radio"
      data-slot="radio"
      data-pending={pending ? '' : undefined}
      aria-disabled={blocked ? true : undefined}
      className={cn(
        'size-4 accent-(color:--primary) outline-none focus-ring disabled:cursor-not-allowed disabled:opacity-50 data-pending:opacity-50',
        className,
      )}
      onChange={(event) => {
        if (blocked) return;
        onChange?.(event);
      }}
      {...props}
    />
  );
}

export { Radio };
