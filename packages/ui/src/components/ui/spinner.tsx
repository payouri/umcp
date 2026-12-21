import { Loader2 } from 'lucide-react';
import type * as React from 'react';
import { cn } from '../../lib/utils.ts';

function Spinner({
  className,
  ...props
}: React.ComponentProps<typeof Loader2>) {
  // The icon hides itself and a hidden text carries the name, so screen
  // readers still hear "En cours" while the layout only holds the icon.
  return (
    <>
      <Loader2
        data-slot="spinner"
        aria-hidden
        className={cn('size-4 animate-spin', className)}
        {...props}
      />
      <span className="sr-only">En cours</span>
    </>
  );
}

export { Spinner };
