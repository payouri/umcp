import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';
import { cn } from '../../lib/utils.ts';

const badgeVariants = cva(
  'inline-flex w-fit shrink-0 items-center justify-center gap-1 rounded-md border px-2 py-0.5 text-xs font-medium whitespace-nowrap',
  {
    variants: {
      variant: {
        default:
          'border-transparent bg-(color:--primary) text-(color:--primary-foreground)',
        secondary:
          'border-transparent bg-(color:--secondary) text-(color:--secondary-foreground)',
        success:
          'border-transparent bg-(color:--success)/15 text-(color:--success)',
        warning:
          'border-transparent bg-(color:--warning)/20 text-(color:--warning-foreground)',
        destructive:
          'border-transparent bg-(color:--destructive)/15 text-(color:--destructive)',
        outline: 'text-(color:--foreground)',
      },
    },
    defaultVariants: { variant: 'default' },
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
