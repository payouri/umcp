import type { ReactNode } from 'react';
import { messageIds } from '../../field-state.ts';
import { FieldError } from './field-error.tsx';

/**
 * The place of the text under a field, as high as its longest message: one line
 * in a wide field, two in a narrow one. A text that gives way to another moves
 * nothing below.
 */
function FieldLine({ children }: { children: ReactNode }) {
  return (
    <div className="@container">
      <div className="min-h-10 @min-[25rem]:min-h-5">{children}</div>
    </div>
  );
}

function HelpText({
  id,
  warning,
  children,
}: {
  id: string;
  warning: boolean;
  children: ReactNode;
}) {
  return (
    <p
      id={id}
      className={
        warning
          ? 'text-sm text-(color:--warning-foreground)'
          : 'text-xs leading-[1.4] text-(color:--muted-foreground)'
      }
    >
      {children}
    </p>
  );
}

/** The help under a field that has no error of its own. */
export function FieldHelp({
  id,
  warning = false,
  children,
}: {
  id: string;
  /** The text warns about what is typed, which stays valid. */
  warning?: boolean;
  children: ReactNode;
}) {
  return (
    <FieldLine>
      <HelpText id={id} warning={warning}>
        {children}
      </HelpText>
    </FieldLine>
  );
}

/**
 * The one text under a field: its error, else its warning, else its help.
 * `messageProps` ties the field to it, from the same `fieldId`.
 */
export function FieldMessage({
  fieldId,
  error,
  warning,
  help,
}: {
  fieldId: string;
  error: string | undefined;
  /** What to know about a valid entry, announced as it appears. */
  warning?: string | undefined;
  help: string;
}) {
  const { errorId, helpId } = messageIds(fieldId);
  const warned = error === undefined && warning !== undefined;
  return (
    <FieldLine>
      <FieldError id={errorId}>{error}</FieldError>
      {error === undefined && !warned && (
        <HelpText id={helpId} warning={false}>
          {help}
        </HelpText>
      )}
      {/* Always there: a live region added with its text is often not read. */}
      <div aria-live="polite">
        {warned && (
          <HelpText id={helpId} warning>
            {warning}
          </HelpText>
        )}
      </div>
    </FieldLine>
  );
}
