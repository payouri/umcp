import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  type RefObject,
} from 'react';
import { type AroundNavHandler, Router } from 'wouter';
import { useHistoryState } from 'wouter/use-browser-location';
import { focusWithRing } from './focus.ts';

/** What the operator does to take the scroll back from a restoration under way. */
const TAKES_OVER = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;

/** The id `createArrivals` puts on each history entry. */
function historyIdOf(state: unknown): string {
  return typeof state === 'object' &&
    state !== null &&
    'historyId' in state &&
    typeof state.historyId === 'string'
    ? state.historyId
    : '';
}

const KEY = 'umcp.scroll';

/** The positions the tab kept before a reload, or none when they are damaged or blocked. */
function readPositions(): Map<string, number> {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '{}');
    const entries: Array<[string, unknown]> = Object.entries(raw ?? {});
    return new Map(
      entries.filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number',
      ),
    );
  } catch {
    return new Map();
  }
}

function writePositions(positions: ReadonlyMap<string, number>) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(Object.fromEntries(positions)));
  } catch {
    // Kept in memory until the page goes.
  }
}

const focusQuietly = (element: HTMLElement) =>
  element.focus({ preventScroll: true });

const browserRestores = () => {
  window.history.scrollRestoration = 'auto';
};
const pageRestores = () => {
  window.history.scrollRestoration = 'manual';
};

/**
 * Where the scroll and the focus go when a page opens (docs/design.md,
 * « Arrivée sur une page »). It lives outside React: a navigation is noted
 * before the page changes and read by the title of the page that opens.
 */
export function createArrivals() {
  let opened = 0;
  const newHistoryState = () => {
    opened += 1;
    return { historyId: `${Date.now().toString(36)}-${opened}` };
  };
  // The entry a tab opens on has no id yet. A reload finds the one it had.
  if (historyIdOf(window.history.state) === '') {
    window.history.replaceState(newHistoryState(), '');
  }

  /** The scroll position each history entry was left at. */
  const positions = readPositions();
  let shown = historyIdOf(window.history.state);
  /** Why the next title shows. Unset, a new entry comes from Back or Forward. */
  let next: 'load' | 'open' | undefined = 'load';
  let titleHadFocus = false;
  let stopRestoring: (() => void) | undefined;

  // A position still being restored is the one to keep: the page is not there yet.
  const leave = () => {
    if (stopRestoring === undefined) positions.set(shown, window.scrollY);
    else stopRestoring();
  };

  const restore = (top: number) => {
    const reached = () => {
      window.scrollTo(0, top);
      return window.scrollY >= top - 1;
    };
    if (reached()) return;
    const growth = new ResizeObserver(() => {
      if (reached()) stop();
    });
    const stop = () => {
      growth.disconnect();
      for (const type of TAKES_OVER) window.removeEventListener(type, stop);
      stopRestoring = undefined;
    };
    growth.observe(document.body);
    for (const type of TAKES_OVER) window.addEventListener(type, stop);
    stopRestoring = stop;
  };

  const aroundNav: AroundNavHandler = (navigate, to, options) => {
    leave();
    next = 'open';
    navigate(to, { ...options, state: newHistoryState() });
  };

  return {
    aroundNav,

    /** The next title opens a page, though the address stays: the login page comes or goes. */
    expect() {
      next = 'open';
    },

    /** A title goes: when it held the focus, the one that takes its place gets it back. */
    titleLeaves(title: HTMLElement) {
      titleHadFocus = document.activeElement === title;
    },

    /** The title of the page under `historyId` is on screen. `field` is the one of a page made for an action. */
    arrive(historyId: string, title: HTMLElement, field: HTMLElement | null) {
      const reason = next ?? (historyId === shown ? 'stay' : 'history');
      const refocus = titleHadFocus;
      next = undefined;
      shown = historyId;
      titleHadFocus = false;
      if (reason === 'stay') {
        if (refocus) focusQuietly(title);
        return;
      }
      if (reason === 'load') {
        if (field !== null) focusWithRing(field);
        return;
      }
      stopRestoring?.();
      if (reason === 'history') {
        focusQuietly(title);
        restore(positions.get(historyId) ?? 0);
        return;
      }
      window.scrollTo(0, 0);
      if (field === null) focusQuietly(title);
      else focusWithRing(field);
    },

    /**
     * Takes over the scroll of Back and Forward. The first load stays the
     * browser's: its own restoration ends after `pageshow`, and it reads the
     * mode the page was left in.
     */
    listen() {
      const takeOver = () => setTimeout(pageRestores, 0);
      const giveBack = () => {
        leave();
        writePositions(positions);
        browserRestores();
      };
      window.addEventListener('popstate', leave);
      window.addEventListener('pageshow', takeOver);
      window.addEventListener('pagehide', giveBack);
      // The page may be on screen before the app is.
      if (document.readyState === 'complete') takeOver();
      return () => {
        stopRestoring?.();
        window.removeEventListener('popstate', leave);
        window.removeEventListener('pageshow', takeOver);
        window.removeEventListener('pagehide', giveBack);
      };
    },
  };
}

export type Arrivals = ReturnType<typeof createArrivals>;

const ArrivalsContext = createContext<Arrivals | undefined>(undefined);

/** Every navigation under this provider, by a link or from code, goes through `arrivals`. */
export function ArrivalsProvider({
  arrivals,
  children,
}: {
  arrivals: Arrivals;
  children: ReactNode;
}) {
  // A layout effect, to listen to `popstate` before wouter does: Chrome calls
  // the listeners of `window` in the order they were added, and React shows the
  // next page between two of them.
  useLayoutEffect(() => arrivals.listen(), [arrivals]);
  return (
    <ArrivalsContext value={arrivals}>
      <Router aroundNav={arrivals.aroundNav}>{children}</Router>
    </ArrivalsContext>
  );
}

/** Tells the arrival rule that `title` heads the page on screen. */
export function useArrival(
  title: RefObject<HTMLElement | null>,
  field: RefObject<HTMLElement | null> | undefined,
) {
  const arrivals = useContext(ArrivalsContext);
  if (arrivals === undefined) {
    throw new Error('ArrivalsProvider is missing above this component');
  }
  const historyId = historyIdOf(useHistoryState());

  useLayoutEffect(() => {
    const element = title.current;
    return () => {
      if (element !== null) arrivals.titleLeaves(element);
    };
  }, [arrivals, title]);

  // Not a layout effect: the field comes after the title, and its ref with it.
  useEffect(() => {
    if (title.current === null) return;
    arrivals.arrive(historyId, title.current, field?.current ?? null);
  }, [arrivals, historyId, title, field]);
}
