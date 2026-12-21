import { cva, type VariantProps } from 'class-variance-authority';
import { CircleAlert, CircleCheck, TriangleAlert, X } from 'lucide-react';
import type * as React from 'react';
import { cn } from '../../lib/utils.ts';
import { Button } from './button.tsx';

const alertVariants = cva(
  'relative block w-full rounded-(--radius-card) border bg-(color:--card) py-3 pr-4 pl-10 text-sm text-(color:--foreground)',
  {
    variants: {
      variant: {
        destructive: 'border-(color:--destructive)',
        warning: 'border-(color:--warning)',
        success: 'border-(color:--success)',
      },
    },
  },
);

/**
 * The icon is in the state color and sits out of the flow, so the alert's own
 * layout (flex, column, no padding) stays up to each caller: the color is never
 * the only information (docs/design.md, Alerte).
 */
const ICONS = {
  destructive: { Icon: CircleAlert, color: 'text-(color:--destructive)' },
  warning: { Icon: TriangleAlert, color: 'text-(color:--warning)' },
  success: { Icon: CircleCheck, color: 'text-(color:--success)' },
};

/**
 * `as="output"` makes the alert a status that screen readers announce without
 * interrupting: the `<output>` element carries the `status` role itself.
 */
function Alert({
  className,
  variant,
  as: Tag = 'div',
  children,
  ...props
}: React.HTMLAttributes<HTMLElement> & {
  variant: NonNullable<VariantProps<typeof alertVariants>['variant']>;
  as?: 'div' | 'output';
}) {
  const { Icon, color } = ICONS[variant];
  return (
    <Tag
      data-slot="alert"
      className={cn(alertVariants({ variant }), className)}
      {...props}
    >
      <Icon
        data-slot="alert-icon"
        className={cn('absolute top-3.5 left-4 size-4', color)}
        aria-hidden
      />
      {children}
    </Tag>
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
