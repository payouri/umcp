import type * as React from 'react';
import { cn } from '../../lib/utils.ts';

function Textarea({ className, ...props }: React.ComponentProps<'textarea'>) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        'min-h-20 w-full rounded-md border border-(color:--input) bg-transparent px-3 py-2 font-mono text-sm shadow-xs outline-none placeholder:text-(color:--muted-foreground) focus-visible:ring-2 focus-visible:ring-(color:--ring) disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
