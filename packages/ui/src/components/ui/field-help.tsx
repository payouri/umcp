import type { ReactNode } from 'react';
import { cn } from '../../lib/utils.ts';

/**
 * The line under a field, there from the start: a warning or a `FieldError`
 * takes its place, so typing moves nothing. `errorProps` ties the field to its `id`.
 */
export function FieldHelp({
  id,
  warning = false,
  live = false,
  children,
}: {
  id: string;
  /** The text warns about what is typed, which stays valid. */
  warning?: boolean;
  /** Screen readers announce the text when it changes. */
  live?: boolean;
  children: ReactNode;
}) {
  return (
    <p
      id={id}
      aria-live={live ? 'polite' : undefined}
      className={cn(
        'text-sm',
        warning
          ? 'text-(color:--warning-foreground)'
          : 'text-(color:--muted-foreground)',
      )}
    >
      {children}
    </p>
  );
}
