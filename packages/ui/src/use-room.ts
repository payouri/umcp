import { useCallback, useSyncExternalStore } from 'react';

/** Tailwind's `md`, where the page of a Profile gets its side panel. */
const PANEL = '(min-width: 48rem)';
/** Tailwind's `lg`: beside the panel, the columns of the matrix overflow under it. */
const MATRIX = '(min-width: 64rem)';

function useMedia(media: string) {
  const subscribe = useCallback(
    (listener: () => void) => {
      const query = window.matchMedia(media);
      query.addEventListener('change', listener);
      return () => query.removeEventListener('change', listener);
    },
    [media],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(media).matches,
  );
}

/** Whether the servers of a Profile fit beside its tools. */
export const usePanelRoom = () => useMedia(PANEL);

/** Whether the matrix of the tools fits beside the servers. */
export const useMatrixRoom = () => useMedia(MATRIX);
