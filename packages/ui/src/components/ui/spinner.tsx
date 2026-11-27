import { Loader2 } from 'lucide-react';
import type * as React from 'react';
import { cn } from '../../lib/utils.ts';

function Spinner({
  className,
  ...props
}: React.ComponentProps<typeof Loader2>) {
  return (
    <Loader2
      role="img"
      aria-label="En cours"
      className={cn('size-4 animate-spin', className)}
      {...props}
    />
  );
}

export { Spinner };
