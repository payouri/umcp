import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type * as React from 'react';
import { useResourceScope } from '../../action.tsx';
import { cn } from '../../lib/utils.ts';
import { Spinner } from './spinner.tsx';

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-colors outline-none focus-visible:ring-2 focus-visible:ring-(color:--ring) disabled:pointer-events-none disabled:opacity-50 data-pending:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          'bg-(color:--primary) text-(color:--primary-foreground) hover:bg-(color:--primary)/90',
        outline:
          'border bg-(color:--background) hover:bg-(color:--accent) hover:text-(color:--accent-foreground)',
        ghost:
          'hover:bg-(color:--accent) hover:text-(color:--accent-foreground)',
        destructive:
          'bg-(color:--destructive) text-white hover:bg-(color:--destructive)/90',
        link: 'font-normal underline',
      },
      size: {
        default: 'h-9 px-4 py-2',
        sm: 'h-8 gap-1.5 px-3',
      },
    },
    defaultVariants: { variant: 'default', size: 'default' },
  },
);

/**
 * Inside a `ResourceScope`, a button ignores clicks while the resource is
 * blocked and takes its disabled look once the action shows as pending.
 * `working` marks the button whose action runs: its spinner replaces `icon`,
 * or sits over the label, which keeps its place so the width does not move.
 */
function Button({
  className,
  variant,
  size,
  asChild = false,
  working = false,
  icon,
  children,
  onClick,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
    working?: boolean;
    icon?: React.ReactNode;
  }) {
  const { blocked, pending } = useResourceScope();
  const spinning = working && pending;
  const Comp = asChild ? Slot.Root : 'button';
  const content = (
    <>
      {icon !== undefined && (spinning ? <Spinner /> : icon)}
      {spinning && icon === undefined ? (
        <>
          <span className="invisible inline-flex items-center gap-[inherit]">
            {children}
          </span>
          <Spinner className="absolute" />
        </>
      ) : (
        children
      )}
    </>
  );
  return (
    <Comp
      data-slot="button"
      data-pending={pending ? '' : undefined}
      aria-disabled={blocked ? true : undefined}
      className={cn(
        buttonVariants({ variant, size, className }),
        spinning && icon === undefined && 'relative',
      )}
      onClick={(event: React.MouseEvent<HTMLButtonElement>) => {
        if (blocked) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      {...props}
    >
      {asChild ? children : content}
    </Comp>
  );
}

export { Button, buttonVariants };
