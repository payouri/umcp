import type { MouseEvent } from 'react';
import { useTexts } from './i18n/context.tsx';

export const MAIN_ID = 'content';

/** « Aller au contenu », the first stop of Tab: past the tabs, to the `<main>` of the shell. */
export function SkipLink() {
  const t = useTexts();
  // Following the anchor would put `#content` in the address and the history.
  const skip = (event: MouseEvent) => {
    event.preventDefault();
    const main = document.getElementById(MAIN_ID);
    main?.scrollIntoView();
    main?.focus({ preventScroll: true });
  };
  return (
    <a
      href={`#${MAIN_ID}`}
      onClick={skip}
      className="focus-ring sr-only rounded-(--radius) border border-(color:--border) bg-(color:--card) text-sm font-medium outline-none focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:px-4 focus:py-2"
    >
      {t.nav.skip}
    </a>
  );
}
