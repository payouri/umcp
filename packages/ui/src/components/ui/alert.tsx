import { cva, type VariantProps } from 'class-variance-authority';
import { X } from 'lucide-react';
import type * as React from 'react';
import { cn } from '../../lib/utils.ts';
import { Button } from './button.tsx';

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

/**
 * An error that stays until it is closed. `label` names what failed, for the
 * close button: two errors on one screen do not read alike.
 */
function DismissibleAlert({
  label,
  onDismiss,
  children,
}: {
  label: string;
  onDismiss: () => void;
  children: React.ReactNode;
}) {
  return (
    <Alert
      variant="destructive"
      role="alert"
      className="flex items-center gap-2"
    >
      <span className="flex-1">{children}</span>
      <Button variant="ghost" size="sm" aria-label={label} onClick={onDismiss}>
        <X aria-hidden />
      </Button>
    </Alert>
  );
}

export { Alert, DismissibleAlert };
