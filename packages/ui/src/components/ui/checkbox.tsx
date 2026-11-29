import type * as React from 'react';
import { useResourceScope } from '../../action.tsx';
import { cn } from '../../lib/utils.ts';
import { PendingStatus } from './pending-status.tsx';
import { PENDING_DIM, PENDING_PULSE } from './pending-style.ts';

/**
 * A native checkbox. Inside a `ResourceScope` it ignores changes while the
 * resource is blocked and takes its disabled look once the action shows as
 * pending. `working` marks the box whose action runs: only the box pulses,
 * its `label` takes the plain disabled look like the other controls.
 */
function Checkbox({
  className,
  working = false,
  label,
  onChange,
  ...props
}: Omit<React.ComponentProps<'input'>, 'type'> & {
  working?: boolean;
  label?: React.ReactNode;
}) {
  const { blocked, pending } = useResourceScope();
  const pulsing = working && pending;
  const inputProps = {
    type: 'checkbox',
    'data-slot': 'checkbox',
    'data-pending': pending ? '' : undefined,
    'data-working': pulsing ? '' : undefined,
    'aria-disabled': blocked ? true : undefined,
    className: cn(
      'size-4 accent-(color:--primary) outline-none focus-ring disabled:cursor-not-allowed disabled:opacity-50',
      PENDING_DIM,
      PENDING_PULSE,
      className,
    ),
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => {
      if (blocked) return;
      onChange?.(event);
    },
    ...props,
  } as const;
  const status = pulsing && <PendingStatus />;
  if (label === undefined) {
    return (
      <>
        <input {...inputProps} />
        {status}
      </>
    );
  }
  return (
    <label className="flex items-center gap-2 text-sm font-normal">
      <input {...inputProps} />
      {status}
      <span
        data-pending={pending ? '' : undefined}
        className="data-pending:opacity-50"
      >
        {label}
      </span>
    </label>
  );
}

export { Checkbox };
