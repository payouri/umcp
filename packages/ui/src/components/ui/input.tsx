import type * as React from 'react';
import { useResourceScope } from '../../action.tsx';
import { cn } from '../../lib/utils.ts';

/**
 * Inside a `ResourceScope`, the field cannot be edited while the resource is blocked.
 * `readOnly` does not hold a file picker, so a blocked file input cancels its click instead.
 */
function Input({
  className,
  type,
  onChange,
  onClick,
  readOnly,
  ...props
}: React.ComponentProps<'input'>) {
  const { blocked, pending } = useResourceScope();
  return (
    <input
      type={type}
      data-slot="input"
      readOnly={blocked || readOnly}
      aria-disabled={blocked ? true : undefined}
      data-pending={pending ? '' : undefined}
      onChange={blocked ? undefined : onChange}
      onClick={
        blocked && type === 'file' ? (event) => event.preventDefault() : onClick
      }
      className={cn(
        'h-9 w-full min-w-0 rounded-md border border-(color:--input) bg-transparent px-3 py-1 text-sm shadow-xs outline-none placeholder:text-(color:--muted-foreground) focus-visible:ring-2 focus-visible:ring-(color:--ring) disabled:opacity-50 data-pending:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export { Input };
