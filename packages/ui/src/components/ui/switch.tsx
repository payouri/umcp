import { Switch as SwitchPrimitive } from 'radix-ui';
import type * as React from 'react';
import { useResourceScope } from '../../action.tsx';
import { cn } from '../../lib/utils.ts';
import { PendingStatus } from './pending-status.tsx';
import { PENDING_DIM, PENDING_PULSE } from './pending-style.ts';

/**
 * Inside a `ResourceScope`, a switch ignores changes while the resource is
 * blocked and takes its disabled look once the action shows as pending.
 * `working` marks the switch whose action runs: it pulses instead.
 */
function Switch({
  className,
  working = false,
  onCheckedChange,
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root> & { working?: boolean }) {
  const { blocked, pending } = useResourceScope();
  const pulsing = working && pending;
  return (
    <>
      <SwitchPrimitive.Root
        data-slot="switch"
        data-pending={pending ? '' : undefined}
        data-working={pulsing ? '' : undefined}
        aria-disabled={blocked ? true : undefined}
        className={cn(
          'peer inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 outline-none focus-ring disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-(color:--primary) data-[state=checked]:bg-(color:--primary) data-[state=checked]:hover:bg-(color:--primary)/90 data-[state=unchecked]:border-(color:--input) data-[state=unchecked]:bg-transparent data-[state=unchecked]:hover:border-(color:--muted-foreground) data-[state=checked]:aria-invalid:border-(color:--destructive) data-[state=unchecked]:aria-invalid:border-(color:--destructive)',
          PENDING_DIM,
          PENDING_PULSE,
          className,
        )}
        onCheckedChange={(checked) => {
          if (blocked) return;
          onCheckedChange?.(checked);
        }}
        {...props}
      >
        <SwitchPrimitive.Thumb
          data-slot="switch-thumb"
          className="pointer-events-none block size-3.5 rounded-full transition-transform data-[state=checked]:translate-x-[1.125rem] data-[state=checked]:bg-(color:--primary-foreground) data-[state=unchecked]:translate-x-0.5 data-[state=unchecked]:bg-(color:--input)"
        />
      </SwitchPrimitive.Root>
      {pulsing && <PendingStatus />}
    </>
  );
}

export { Switch };
