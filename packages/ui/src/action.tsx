import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import type { ResourceKey } from './resource-keys.ts';

/**
 * The delays of an action and the scheduler that counts them. `App` takes it
 * next to its `fetch`, so a test drives time without touching global timers.
 */
export interface Clock {
  /** Before this, a running action shows nothing. */
  delay: number;
  /** Once shown, the indicator stays at least this long. */
  minDuration: number;
  setTimeout(callback: () => void, ms: number): number;
  clearTimeout(handle: number): void;
}

export const DEFAULT_CLOCK: Clock = {
  delay: 300,
  minDuration: 400,
  setTimeout: (callback, ms) => window.setTimeout(callback, ms),
  clearTimeout: (handle) => window.clearTimeout(handle),
};

/** `blocked`: clicks are ignored. `pending`: the indicator and the disabled look show. */
type ResourceStatus = 'idle' | 'blocked' | 'pending';

/** What the resources of the screen are doing, by key. */
class ResourceStore {
  private readonly runs = new Map<
    string,
    { status: Exclude<ResourceStatus, 'idle'>; label: string | undefined }
  >();
  private readonly listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  status(key: string): ResourceStatus {
    return this.runs.get(key)?.status ?? 'idle';
  }

  /** The most advanced status among the keys: pending wins over blocked. */
  statusOf(keys: readonly string[]): ResourceStatus {
    const statuses = keys.map((key) => this.status(key));
    if (statuses.includes('pending')) return 'pending';
    return statuses.includes('blocked') ? 'blocked' : 'idle';
  }

  /** The control that started the action on the resource, when it named one. */
  label(key: string): string | undefined {
    return this.runs.get(key)?.label;
  }

  set(key: string, status: ResourceStatus, label = this.label(key)) {
    if (status === 'idle') this.runs.delete(key);
    else this.runs.set(key, { status, label });
    for (const listener of this.listeners) listener();
  }
}

interface Actions {
  clock: Clock;
  store: ResourceStore;
}

const ActionsContext = createContext<Actions | undefined>(undefined);

export function ActionsProvider({
  clock,
  children,
}: {
  clock: Clock;
  children: ReactNode;
}) {
  const [store] = useState(() => new ResourceStore());
  const value = useMemo(() => ({ clock, store }), [clock, store]);
  return <ActionsContext value={value}>{children}</ActionsContext>;
}

export function useClock(): Clock {
  return useActions().clock;
}

function useActions(): Actions {
  const actions = useContext(ActionsContext);
  if (actions === undefined) {
    throw new Error('ActionsProvider is missing above this component');
  }
  return actions;
}

interface ActionHandlers<T> {
  onSuccess?: (value: T) => void;
  onError?: (error: unknown) => void;
}

interface RunOptions<T, L extends string = never> extends ActionHandlers<T> {
  /** Called when the task starts, never for a call that `run` ignores. */
  onStart?: () => void;
  /** Names the control that starts the action, for `working`. */
  label?: L;
}

export interface Resource<L extends string = never> {
  blocked: boolean;
  pending: boolean;
  /** Whether the running action was started by the control with this label. */
  working: (label: L) => boolean;
  /**
   * Runs a task on the resource. A call made while the resource is blocked is
   * ignored. The handlers and the unblocking come together, once the task
   * is done, the queries it invalidates are read again and the indicator, if
   * it showed, has stayed its minimum.
   */
  run<T>(task: () => Promise<T>, options?: RunOptions<T, L>): Promise<void>;
}

const NO_KEYS: readonly ResourceKey[] = [];

/**
 * The state of one resource, and the way to act on it. `blockedBy` names the
 * other resources whose actions block this one too: the resource reads as
 * blocked, or pending, while any of them is, and `run` ignores a call made
 * meanwhile. An action started here still runs on `key` alone, and `working`
 * names only its controls. Pass `blockedBy` as a constant so `run` keeps its
 * identity.
 */
export function useResource<L extends string = never>(
  key: ResourceKey<L>,
  { blockedBy = NO_KEYS }: { blockedBy?: readonly ResourceKey[] } = {},
): Resource<L> {
  const { clock, store } = useActions();
  const status = useSyncExternalStore(store.subscribe, () =>
    store.statusOf([key, ...blockedBy]),
  );
  const label = useSyncExternalStore(store.subscribe, () => store.label(key));

  const run = useCallback(
    async <T,>(task: () => Promise<T>, options: RunOptions<T, L> = {}) => {
      if (store.statusOf([key, ...blockedBy]) !== 'idle') return;
      store.set(key, 'blocked', options.label);
      options.onStart?.();
      let shown: Promise<void> | undefined;
      const showTimer = clock.setTimeout(() => {
        store.set(key, 'pending');
        shown = new Promise((resolve) => {
          clock.setTimeout(resolve, clock.minDuration);
        });
      }, clock.delay);
      const outcome = await task().then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      clock.clearTimeout(showTimer);
      await shown;
      if (outcome.ok) options.onSuccess?.(outcome.value);
      else options.onError?.(outcome.error);
      store.set(key, 'idle');
    },
    [clock, store, key, blockedBy],
  );

  return {
    blocked: status !== 'idle',
    pending: status === 'pending',
    working: (of: L) => label === of,
    run,
  };
}

/**
 * The first load of a screen. `busy` holds from the start until the content
 * may show: the spinner that appeared stays its minimum before it gives way.
 */
export function useInitialLoad(loading: boolean) {
  const { clock } = useActions();
  const [shown, setShown] = useState(false);
  const [held, setHeld] = useState(false);

  useEffect(() => {
    if (!loading) return;
    const timer = clock.setTimeout(() => {
      setShown(true);
      setHeld(true);
    }, clock.delay);
    // The load ends: the next one waits its delay again before it shows.
    return () => {
      clock.clearTimeout(timer);
      setShown(false);
    };
  }, [loading, clock]);

  useEffect(() => {
    if (!held) return;
    const timer = clock.setTimeout(() => setHeld(false), clock.minDuration);
    return () => clock.clearTimeout(timer);
  }, [held, clock]);

  return { busy: loading || held, spinner: (loading && shown) || held };
}

/** What a control reads from the form or dialog that holds it. */
const ScopeContext = createContext<Pick<Resource, 'blocked' | 'pending'>>({
  blocked: false,
  pending: false,
});

export function ResourceScope({
  resource,
  children,
}: {
  resource: Pick<Resource, 'blocked' | 'pending'>;
  children: ReactNode;
}) {
  return <ScopeContext value={resource}>{children}</ScopeContext>;
}

export const useResourceScope = () => useContext(ScopeContext);
