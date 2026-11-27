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
        'min-h-20 w-full rounded-md border border-(color:--input) bg-transparent px-3 py-2 font-mono text-sm shadow-xs outline-none placeholder:text-(color:--muted-foreground) focus-visible:ring-2 focus-visible:ring-(color:--ring) disabled:opacity-50 data-pending:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
