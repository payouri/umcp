import {
  createContext,
  type MouseEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { useLocation } from 'wouter';
import { ConfirmDialog } from './confirm-dialog.tsx';
import { leaveResource } from './resource-keys.ts';

interface LeaveGuard {
  /** Counts one more draft that leaving would lose; returns its release. */
  hold: () => () => void;
  /** The click on a link to `href`: while a draft is held, asks first. */
  follow: (event: MouseEvent, href: string) => void;
  /** Goes to `href`, then runs `after`: while a draft is held, asks first. */
  go: (href: string, after?: () => void) => void;
}

interface Leaving {
  href: string;
  after?: () => void;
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
 * provider, and `beforeunload` covers closing and reloading the tab.
 */
export function LeaveGuardProvider({ children }: { children: ReactNode }) {
  const [, navigate] = useLocation();
  const [held, setHeld] = useState(0);
  const [pending, setPending] = useState<Leaving>();

  const hold = useCallback(() => {
    setHeld((count) => count + 1);
    return () => setHeld((count) => count - 1);
  }, []);

  const follow = useCallback(
    (event: MouseEvent, href: string) => {
      if (held === 0) return;
      event.preventDefault();
      setPending({ href });
    },
    [held],
  );

  const go = useCallback(
    (href: string, after?: () => void) => {
      if (held > 0) {
        setPending({ href, after });
        return;
      }
      navigate(href);
      after?.();
    },
    [held, navigate],
  );

  useEffect(() => {
    if (held === 0) return;
    window.addEventListener('beforeunload', promptOnUnload);
    return () => window.removeEventListener('beforeunload', promptOnUnload);
  }, [held]);

  const guard = useMemo(() => ({ hold, follow, go }), [hold, follow, go]);

  return (
    <LeaveGuardContext.Provider value={guard}>
      {children}
      {pending !== undefined && (
        <ConfirmDialog
          resourceKey={leaveResource}
          title="Quitter sans enregistrer ?"
          description="Les modifications de l’entrée ne sont pas enregistrées : elles seront perdues."
          confirmLabel="Quitter la page"
          failureText="Impossible de quitter la page."
          task={() => Promise.resolve()}
          onDone={() => {
            navigate(pending.href);
            pending.after?.();
          }}
          onClose={() => setPending(undefined)}
        />
      )}
    </LeaveGuardContext.Provider>
  );
}

/** While `edited`, leaving the page by a link, or closing or reloading the tab, asks first. */
export function useLeaveGuard(edited: boolean) {
  const { hold } = useContext(LeaveGuardContext);
  useEffect(() => (edited ? hold() : undefined), [edited, hold]);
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
