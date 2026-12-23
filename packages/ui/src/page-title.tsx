import { type ReactNode, type RefObject, useEffect, useRef } from 'react';
import { useArrival } from './arrival.tsx';
import { cn } from './lib/utils.ts';

/**
 * The h1 of a page, its tab title, and where the focus lands on arrival. Each
 * page shows exactly one, while it loads and when what it names does not exist.
 */
export function PageTitle({
  title,
  id,
  field,
  className,
  children = title,
}: {
  /** The name of the page, for the tab. It also shows, unless `children` does. */
  title: string;
  id?: string;
  /** The field a page made for one action opens on (docs/design.md, « Arrivée sur une page »). */
  field?: RefObject<HTMLElement | null>;
  className?: string;
  children?: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useArrival(heading, field);
  useEffect(() => {
    document.title = `${title} · umcp`;
  }, [title]);
  return (
    <h1
      ref={heading}
      id={id}
      tabIndex={-1}
      className={cn(
        'text-xl leading-tight font-semibold outline-none',
        className,
      )}
    >
      {children}
    </h1>
  );
}
