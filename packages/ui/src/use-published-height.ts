import { useCallback } from 'react';

/**
 * Keeps the height of what sticks to an edge of the screen in a CSS variable
 * of the page, for what sticks or scrolls beside it. A bar grows when its
 * buttons wrap or when it shows an error, so no constant holds.
 */
export function usePublishedHeight(variable: `--${string}`) {
  return useCallback(
    (bar: HTMLElement | null) => {
      if (bar === null) return undefined;
      const { style } = document.documentElement;
      const publish = () =>
        style.setProperty(variable, `${bar.offsetHeight}px`);
      publish();
      const resizes = new ResizeObserver(publish);
      resizes.observe(bar);
      return () => {
        resizes.disconnect();
        style.removeProperty(variable);
      };
    },
    [variable],
  );
}
