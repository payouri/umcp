import { cva, type VariantProps } from 'class-variance-authority';
import { Slot } from 'radix-ui';
import type * as React from 'react';
import { cn } from '../../lib/utils.ts';
import { PENDING_DIM } from './pending-style.ts';
import { Spinner } from './spinner.tsx';
import { useResourceControl } from './use-resource-control.ts';

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-(--radius) text-sm font-medium whitespace-nowrap transition-colors duration-150 outline-none focus-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          'bg-(color:--primary) text-(color:--primary-foreground) hover:bg-(color:--primary)/90',
        outline:
          'border border-(color:--input) bg-transparent hover:bg-(color:--accent) hover:text-(color:--accent-foreground)',
        ghost:
          'hover:bg-(color:--accent) hover:text-(color:--accent-foreground)',
        destructive:
          'bg-(color:--destructive) text-(color:--destructive-foreground) hover:bg-(color:--destructive)/90',
        link: 'h-auto! p-0! text-(color:--primary) underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-(--control-height) px-4',
        sm: 'h-(--control-height-sm) gap-1.5 px-3',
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
  const { pending, attrs, guard } = useResourceControl();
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
      {...attrs}
      className={cn(
        buttonVariants({ variant, size, className }),
        PENDING_DIM,
        spinning && icon === undefined && 'relative',
      )}
      onClick={guard(onClick, (event: React.MouseEvent<HTMLButtonElement>) =>
        event.preventDefault(),
      )}
      {...props}
    >
      {asChild ? children : content}
    </Comp>
  );
}

export { Button, buttonVariants };
