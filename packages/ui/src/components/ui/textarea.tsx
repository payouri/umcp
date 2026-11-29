import type * as React from 'react';
import { useResourceScope } from '../../action.tsx';
import { cn } from '../../lib/utils.ts';

/** Inside a `ResourceScope`, the field cannot be edited while the resource is blocked. */
function Textarea({
  className,
  readOnly,
  onChange,
  ...props
}: React.ComponentProps<'textarea'>) {
  const { blocked, pending } = useResourceScope();
  return (
    <textarea
      data-slot="textarea"
      readOnly={blocked || readOnly}
      aria-disabled={blocked ? true : undefined}
      data-pending={pending ? '' : undefined}
      onChange={blocked ? undefined : onChange}
      className={cn(
        'min-h-20 w-full rounded-(--radius) border border-(color:--input) bg-transparent px-3 py-2 mono-inline leading-normal transition-colors duration-150 outline-none placeholder:text-(color:--muted-foreground) hover:border-(color:--muted-foreground) focus-ring disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-(color:--destructive) data-pending:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
