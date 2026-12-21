import {
  hashKey,
  type QueryClient,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { Client, Problem } from '@umcp/contracts';
import { useCallback, useSyncExternalStore } from 'react';
import { Alert } from './components/ui/alert.tsx';
import { useGuardedNavigate } from './leave-guard.tsx';
import { ProblemsBanner } from './problems-banner.tsx';
import { serverRowId } from './server-list.tsx';
import { STATE_KEY, stateQueryOptions } from './state-query.ts';
import { type SeenErrors, useSeenErrors } from './use-seen-errors.ts';

/** One missed poll is a network hiccup: the banner waits for the second in a row. */
const POLLS_BEFORE_BANNER = 2;

type Streak = { count: number; listeners: Set<() => void>; following: boolean };

/**
 * Per client, and kept outside React: the count follows the query cache's
 * history, not a render, so a render React throws away moves nothing. It also
 * survives the screen change that remounts the banner.
 */
const streaks = new WeakMap<QueryClient, Streak>();

function streakOf(queryClient: QueryClient): Streak {
  let streak = streaks.get(queryClient);
  if (streak === undefined) {
    streak = { count: 0, listeners: new Set(), following: false };
    streaks.set(queryClient, streak);
  }
  return streak;
}

const STATE_HASH = hashKey(STATE_KEY);

/**
 * Counts the polls that fail in a row from the query cache: each final failure
 * of `/api/state` adds one, a success resets the count. Subscribed once per
 * client and never dropped, so a banner that unmounts misses no poll.
 */
function followPolls(queryClient: QueryClient) {
  const streak = streakOf(queryClient);
  if (streak.following) return;
  streak.following = true;
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== 'updated' || event.query.queryHash !== STATE_HASH) {
      return;
    }
    if (event.action.type === 'success') streak.count = 0;
    else if (event.action.type === 'error') streak.count += 1;
    else return;
    for (const listener of streak.listeners) listener();
  });
}

/**
 * The state the global banner reads, and the « seen » cursors it shares with
 * the page. The query's own failure count restarts at each fetch, so the polls
 * that fail in a row are counted apart from the render: each failed poll adds
 * one, a successful poll resets the count.
 */
export function useBannerState(client: Client) {
  const queryClient = useQueryClient();
  const state = useQuery(stateQueryOptions(client));
  const subscribe = useCallback(
    (listener: () => void) => {
      followPolls(queryClient);
      const { listeners } = streakOf(queryClient);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    [queryClient],
  );
  const failures = useSyncExternalStore(
    subscribe,
    () => streaks.get(queryClient)?.count ?? 0,
  );
  return {
    state,
    seen: useSeenErrors(state.data),
    unreachable: failures >= POLLS_BEFORE_BANNER,
  };
}

/** Waits for the target screen to render before it scrolls to the place. */
function reveal(id: string, fallback?: string) {
  setTimeout(() => {
    const target =
      document.getElementById(id) ??
      (fallback === undefined ? null : document.getElementById(fallback));
    target?.scrollIntoView?.({ block: 'center' });
    target?.focus();
  }, 0);
}

/** The global banner of every authenticated screen: the Problems (spec section 11.1), or « Gateway injoignable » in their place. */
export function GlobalBanner({
  state,
  unseen,
  unreachable,
}: {
  state: ReturnType<typeof useBannerState>['state'];
  unseen: SeenErrors['unseen'];
  unreachable: boolean;
}) {
  const navigate = useGuardedNavigate();
  if (unreachable) {
    return (
      <Alert variant="destructive" role="alert">
        Gateway injoignable. Nouvel essai dans quelques secondes.
      </Alert>
    );
  }
  if (state.data === undefined) return null;
  const data = state.data;

  const canOpen = ({ carrier }: Problem) =>
    carrier.kind === 'secret' ||
    (carrier.name !== undefined &&
      (carrier.kind === 'profile' ||
        (carrier.kind === 'entry' &&
          data.servers[carrier.name] !== undefined)));

  const open = ({ carrier }: Problem) => {
    const { name } = carrier;
    if (carrier.kind === 'secret') {
      navigate('/secrets');
      return;
    }
    if (name === undefined) return;
    if (carrier.kind === 'profile') {
      navigate('/', () => reveal(`profile-${name}`, 'profiles-title'));
      return;
    }
    const row = document.getElementById(serverRowId(name));
    if (row === null) {
      navigate(`/servers/${encodeURIComponent(name)}`);
      return;
    }
    row.scrollIntoView?.({ block: 'center' });
    row.focus();
  };

  return (
    <ProblemsBanner
      problems={data.problems}
      unseen={unseen}
      canOpen={canOpen}
      onOpen={open}
    />
  );
}
