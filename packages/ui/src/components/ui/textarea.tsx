import type * as React from 'react';
import { cn } from '../../lib/utils.ts';
import { PENDING_DIM } from './pending-style.ts';
import { useResourceControl } from './use-resource-control.ts';

/** Inside a `ResourceScope`, the field cannot be edited while the resource is blocked. */
function Textarea({
  className,
  readOnly,
  onChange,
  ...props
}: React.ComponentProps<'textarea'>) {
  const { blocked, attrs, guard } = useResourceControl();
  return (
    <textarea
      data-slot="textarea"
      readOnly={blocked || readOnly}
      {...attrs}
      onChange={guard(onChange)}
      className={cn(
        'min-h-20 w-full rounded-(--radius) border border-(color:--input) bg-transparent px-3 py-2 mono-inline leading-normal transition-colors duration-150 outline-none placeholder:text-(color:--muted-foreground) hover:border-(color:--muted-foreground) focus-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-(color:--destructive)',
        PENDING_DIM,
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
