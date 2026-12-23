import { useCallback, useEffect, useRef, useState } from 'react';

const RING_SHOWN = 'data-focus-shown';

/**
 * Moves the focus with its ring. After a mouse click, `:focus-visible` may not
 * match a radio, a list or a file field focused from code: the attribute shows
 * the ring until the focus leaves.
 */
export function focusWithRing(element: HTMLElement) {
  element.setAttribute(RING_SHOWN, '');
  element.addEventListener('blur', () => element.removeAttribute(RING_SHOWN), {
    once: true,
  });
  element.focus();
}

const IN_ERROR = '[aria-invalid="true"], [data-error-list]';

function focusFirstError(container: HTMLElement | null) {
  const target = container?.querySelector<HTMLElement>(IN_ERROR);
  if (target === null || target === undefined) return;
  // A folded section cannot take the focus.
  const folded = target.closest<HTMLDetailsElement>('details:not([open])');
  if (folded !== null) folded.open = true;
  focusWithRing(target);
}

/**
 * The rule of every form (docs/design.md, « Envoi d'un formulaire »): sending
 * with an error leads to the first field in error, in the order of the page.
 * Call `focusError` with the state change that marks the fields: the focus
 * moves once they are rendered.
 */
export function useErrorFocus<T extends HTMLElement>() {
  const container = useRef<T>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (asked > 0) focusFirstError(container.current);
  }, [asked]);
  const focusError = useCallback(() => setAsked((count) => count + 1), []);
  return { container, focusError };
}
