import {
  type QueryClient,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { Client, Problem } from '@umcp/contracts';
import { useLocation } from 'wouter';
import { Alert } from './components/ui/alert.tsx';
import { ProblemsBanner } from './problems-banner.tsx';
import { serverRowId } from './server-list.tsx';
import { stateQueryOptions } from './state-query.ts';
import { type SeenErrors, useSeenErrors } from './use-seen-errors.ts';

/** One missed poll is a network hiccup: the banner waits for the second in a row. */
const POLLS_BEFORE_BANNER = 2;

type Streak = { count: number; errorAt: number; dataAt: number };

/** Per client, not per component: the count survives the screen change that remounts the banner. */
const streaks = new WeakMap<QueryClient, Streak>();

/** Folds one render of the poll into the failures in a row. Reading it twice with the same timestamps counts once. */
function failuresInARow(
  queryClient: QueryClient,
  errorAt: number,
  dataAt: number,
) {
  let streak = streaks.get(queryClient) ?? { count: 0, errorAt: 0, dataAt: 0 };
  if (dataAt !== streak.dataAt) streak = { ...streak, count: 0, dataAt };
  if (errorAt > 0 && errorAt !== streak.errorAt) {
    streak = { ...streak, count: streak.count + 1, errorAt };
  }
  streaks.set(queryClient, streak);
  return streak.count;
}

/**
 * The state the global banner reads, and the « seen » cursors it shares with
 * the page. The query's own failure count restarts at each fetch, so the polls
 * that fail in a row are counted here: each failed poll adds one, a successful
 * poll resets the count.
 */
export function useBannerState(client: Client) {
  const queryClient = useQueryClient();
  const state = useQuery(stateQueryOptions(client));
  const failures = failuresInARow(
    queryClient,
    state.errorUpdatedAt,
    state.dataUpdatedAt,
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
  const [, navigate] = useLocation();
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
      navigate('/');
      reveal(`profile-${name}`, 'profiles-title');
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
