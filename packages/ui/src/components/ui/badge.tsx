import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';
import { cn } from '../../lib/utils.ts';

/**
 * One state, one color on every screen: the light of each state variant and
 * its text color when the state is written without a pill (docs/design.md).
 */
export const STATE_COLORS = {
  success: { led: '[--c:var(--led-success)]', text: 'text-(color:--success)' },
  idle: { led: '[--c:var(--led-idle)]', text: 'text-(color:--idle)' },
  warning: {
    led: '[--c:var(--led-warning)]',
    text: 'text-(color:--warning-foreground)',
  },
  destructive: {
    led: '[--c:var(--led-destructive)]',
    text: 'text-(color:--destructive)',
  },
} as const;

export type StateVariant = keyof typeof STATE_COLORS;

/**
 * A round pill with a status light and its label: the color is never the only
 * information. `neutral` has no light, for a label that is not a state.
 */
const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center justify-center gap-1.5 rounded-full border border-(color:--border) px-2 py-0.5 text-xs font-medium whitespace-nowrap text-(color:--foreground)',
  {
    variants: {
      variant: {
        neutral: '',
        success: `led ${STATE_COLORS.success.led}`,
        idle: `led ${STATE_COLORS.idle.led}`,
        warning: `led ${STATE_COLORS.warning.led}`,
        destructive: `led ${STATE_COLORS.destructive.led}`,
      },
    },
    defaultVariants: { variant: 'neutral' },
  },
);

function Badge({
  className,
  variant,
  ...props
}: React.ComponentProps<'span'> & VariantProps<typeof badgeVariants>) {
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
