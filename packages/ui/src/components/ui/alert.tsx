import { cva, type VariantProps } from 'class-variance-authority';
import type * as React from 'react';
import { cn } from '../../lib/utils.ts';

const alertVariants = cva(
  'relative w-full rounded-lg border px-4 py-3 text-sm',
  {
    variants: {
      variant: {
        default: 'bg-(color:--card) text-(color:--card-foreground)',
        destructive:
          'border-(color:--destructive)/40 bg-(color:--destructive)/10 text-(color:--destructive)',
        warning:
          'border-(color:--warning)/50 bg-(color:--warning)/15 text-(color:--warning-foreground)',
        success:
          'border-(color:--success)/40 bg-(color:--success)/10 text-(color:--success)',
      },
    },
    defaultVariants: { variant: 'default' },
  },
);

function Alert({
  className,
  variant,
  ...props
}: React.ComponentProps<'div'> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Alert };
