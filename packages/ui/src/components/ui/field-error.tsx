import type { ReactNode } from 'react';

/** The message under a field in error, announced as it appears. `errorProps` ties the field to its `id`. */
export function FieldError({
  id,
  children,
}: {
  id: string;
  /** Nothing shows without a message. */
  children: ReactNode;
}) {
  if (children === undefined) return null;
  return (
    <p id={id} role="alert" className="text-sm text-(color:--destructive)">
      {children}
    </p>
  );
}
