import {
  createContext,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLocation } from 'wouter';
import { ConfirmDialog } from './confirm-dialog.tsx';
import { useTexts } from './i18n/context.tsx';
import { leaveResource } from './resource-keys.ts';

interface LeaveGuard {
  /**
   * Counts one more draft that leaving would lose, with the sentence the
   * dialog says of it; returns its release.
   */
  hold: (description: string) => () => void;
  /** The click on a link to `href`: while a draft is held, asks first. */
  follow: (event: MouseEvent, href: string) => void;
  /** Goes to `href`, then runs `after`: while a draft is held, asks first. */
  go: (href: string, after?: () => void) => void;
}

interface Held {
  description: string;
}

const LeaveGuardContext = createContext<LeaveGuard>({
  hold: () => () => {},
  follow: () => {},
  go: () => {},
});

const promptOnUnload = (event: BeforeUnloadEvent) => {
  event.preventDefault();
};

/**
 * wouter has no navigation blocker: the links of the screen ask through this
 * provider, Back and Forward are put back until the answer, and
 * `beforeunload` covers closing and reloading the tab.
 */
export function LeaveGuardProvider({ children }: { children: ReactNode }) {
  const t = useTexts();
  const [, navigate] = useLocation();
  const [held, setHeld] = useState<readonly Held[]>([]);
  const [leave, setLeave] = useState<() => void>();
  /** The page that holds a draft, until the operator chooses to leave it. */
  const heldPage = useRef<{ href: string; historyState: unknown }>(undefined);
  const holding = held.length > 0;

  const hold = useCallback((description: string) => {
    const draft = { description };
    setHeld((drafts) => [...drafts, draft]);
    return () => setHeld((drafts) => drafts.filter((d) => d !== draft));
  }, []);

  const go = useCallback(
    (href: string, after?: () => void) => {
      const leaving = () => {
        navigate(href);
        after?.();
      };
      if (holding) setLeave(() => leaving);
      else leaving();
    },
    [holding, navigate],
  );

  const follow = useCallback(
    (event: MouseEvent, href: string) => {
      if (!holding) return;
      event.preventDefault();
      go(href);
    },
    [holding, go],
  );

  // A layout effect, added once: Chrome calls the listeners of `window` in the
  // order they were added, and React shows the next page between two of them.
  // Added after the one of wouter, this one would be gone before its turn.
  useLayoutEffect(() => {
    // The router is about to follow the history entry: the page's own goes
    // back on top until the answer, and leaving goes back to the one asked for.
    // It keeps its own state, so the arrival rule sees that nothing moved.
    const onPopState = () => {
      const page = heldPage.current;
      if (page === undefined) return;
      window.history.pushState(page.historyState, '', page.href);
      setLeave(() => () => {
        heldPage.current = undefined;
        window.history.back();
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    if (!holding) return;
    heldPage.current = {
      href: window.location.href,
      historyState: window.history.state,
    };
    window.addEventListener('beforeunload', promptOnUnload);
    return () => {
      heldPage.current = undefined;
      window.removeEventListener('beforeunload', promptOnUnload);
    };
  }, [holding]);

  const guard = useMemo(() => ({ hold, follow, go }), [hold, follow, go]);
  const description = held.at(-1)?.description;

  return (
    <LeaveGuardContext.Provider value={guard}>
      {children}
      {leave !== undefined && description !== undefined && (
        <ConfirmDialog
          resourceKey={leaveResource}
          title={t.common.leave.title}
          description={description}
          confirmLabel={t.common.leave.confirm}
          failureText={t.common.leave.failed}
          task={() => Promise.resolve()}
          onDone={leave}
          onClose={() => setLeave(undefined)}
        />
      )}
    </LeaveGuardContext.Provider>
  );
}

/**
 * While `edited`, leaving the page by a link, by Back or Forward, or by
 * closing or reloading the tab, asks first; the dialog says `description`.
 */
export function useLeaveGuard(edited: boolean, description: string) {
  const { hold } = useContext(LeaveGuardContext);
  useEffect(
    () => (edited ? hold(description) : undefined),
    [edited, description, hold],
  );
}

/** Navigation from code, such as a Problem opened from the banner: asks first like a link. */
export function useGuardedNavigate() {
  return useContext(LeaveGuardContext).go;
}

/** The `onClick` of a link to `href` that leaves the page. */
export function useGuardedLink(href: string) {
  const { follow } = useContext(LeaveGuardContext);
  return (event: MouseEvent) => follow(event, href);
}
