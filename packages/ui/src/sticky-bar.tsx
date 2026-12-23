import type { ComponentProps } from 'react';
import { cn } from './lib/utils.ts';
import { usePublishedHeight } from './use-published-height.ts';

/**
 * The bar stuck to the bottom of a long page (docs/design.md, « Barre d'action
 * collée »). `styles.css` keeps its height free by `data-sticky-bar`.
 */
export function StickyBar({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      ref={usePublishedHeight('--sticky-bar')}
      data-sticky-bar
      className={cn(
        'sticky bottom-0 z-10 -mx-4 flex border-t bg-(color:--background) px-4 py-3',
        className,
      )}
      {...props}
    />
  );
}
