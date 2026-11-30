import type * as React from 'react';
import { cn } from '../../lib/utils.ts';
import { PENDING_DIM } from './pending-style.ts';
import { useResourceControl } from './use-resource-control.ts';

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
  const { blocked, attrs, guard } = useResourceControl();
  return (
    <input
      type={type}
      data-slot="input"
      readOnly={blocked || readOnly}
      {...attrs}
      onChange={guard(onChange)}
      onClick={
        type === 'file'
          ? guard(onClick, (event) => event.preventDefault())
          : onClick
      }
      className={cn(
        'h-(--control-height) w-full min-w-0 rounded-(--radius) border border-(color:--input) bg-transparent px-3 py-1 text-sm transition-colors duration-150 outline-none file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-(color:--muted-foreground) hover:border-(color:--muted-foreground) focus-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-(color:--destructive)',
        PENDING_DIM,
        className,
      )}
      {...props}
    />
  );
}

export { Input };
