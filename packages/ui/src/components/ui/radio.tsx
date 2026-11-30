import type * as React from 'react';
import { cn } from '../../lib/utils.ts';
import { PENDING_DIM } from './pending-style.ts';
import { useResourceControl } from './use-resource-control.ts';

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
  const { attrs, guard } = useResourceControl();
  return (
    <input
      type="radio"
      data-slot="radio"
      {...attrs}
      className={cn(
        'size-4 accent-(color:--primary) outline-none focus-ring disabled:cursor-not-allowed disabled:opacity-50',
        PENDING_DIM,
        className,
      )}
      onChange={guard(onChange)}
      {...props}
    />
  );
}

export { Radio };
