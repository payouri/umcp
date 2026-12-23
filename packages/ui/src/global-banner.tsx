import {
  hashKey,
  type QueryClient,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { Client, Problem, ServerState, State } from '@umcp/contracts';
import { useCallback, useSyncExternalStore } from 'react';
import { Alert } from './components/ui/alert.tsx';
import { STATE_COLORS } from './components/ui/badge.tsx';
import { useTexts } from './i18n/context.tsx';
import { useGuardedNavigate } from './leave-guard.tsx';
import { cn } from './lib/utils.ts';
import { ProblemsBanner } from './problems-banner.tsx';
import { announcement, newProblems, problemKey } from './problems-model.ts';
import { secretRowId } from './secret-row-id.ts';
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

/** How long the target screen has to render the place, its own read included: 40 tries 50 ms apart. */
const REVEAL_TRIES = 40;
const REVEAL_EVERY_MS = 50;

/** The reveal under way: a new one replaces it, so an older click does not take the focus back. */
let revealing: ReturnType<typeof setTimeout> | undefined;

/**
 * Waits for the target screen to render before it scrolls to the place. A
 * place with a fallback is on screen at once or not at all. One without, a
 * Secret's row, comes with the list the Secrets page reads as it opens: it is
 * looked for again for a while.
 */
function reveal(id: string, fallback?: string, tries = REVEAL_TRIES) {
  clearTimeout(revealing);
  revealing = setTimeout(
    () => {
      revealing = undefined;
      const found = document.getElementById(id);
      if (found === null && fallback === undefined && tries > 1) {
        reveal(id, fallback, tries - 1);
        return;
      }
      const target =
        found ??
        (fallback === undefined ? null : document.getElementById(fallback));
      target?.scrollIntoView?.({ block: 'center' });
      target?.focus();
    },
    tries === REVEAL_TRIES ? 0 : REVEAL_EVERY_MS,
  );
}

/**
 * « Aucun problème » in the header, once the state is read. Nothing while the
 * first read is in flight nor when the Gateway is unreachable: the UI does not
 * say there is no Problem without knowing.
 */
export function NoProblems({
  state,
  unreachable,
}: {
  state: { data: State | undefined };
  unreachable: boolean;
}) {
  const t = useTexts();
  if (unreachable || state.data?.problems.length !== 0) return null;
  return (
    <span
      className={cn(
        'led inline-flex items-center gap-1.5 text-[13px] whitespace-nowrap text-(color:--muted-foreground)',
        STATE_COLORS.success.led,
      )}
    >
      {t.problems.none}
    </span>
  );
}

/** What a reading added. Kept as data: the sentence follows the language. */
type News = {
  added: readonly Problem[];
  states: ReadonlyMap<string, ServerState>;
};

const NOTHING_NEW: News = { added: [], states: new Map() };

type Announcer = {
  /** The Problems of the last reading, by key. Unset until the first one. */
  keys: ReadonlySet<string> | undefined;
  news: News;
  listeners: Set<() => void>;
  following: boolean;
};

/**
 * Per client, and kept outside React like the poll streaks: each screen mounts
 * its own Shell, and a baseline held by a component would start over at each
 * screen change, missing a Problem that comes with the next screen.
 */
const announcers = new WeakMap<QueryClient, Announcer>();

function announcerOf(queryClient: QueryClient): Announcer {
  let announcer = announcers.get(queryClient);
  if (announcer === undefined) {
    const known = queryClient.getQueryData<State>(STATE_KEY);
    announcer = {
      keys:
        known === undefined
          ? undefined
          : new Set(known.problems.map(problemKey)),
      news: NOTHING_NEW,
      listeners: new Set(),
      following: false,
    };
    announcers.set(queryClient, announcer);
  }
  return announcer;
}

/**
 * Compares each reading of `/api/state` with the previous one. The news is
 * emptied when nothing is new, so a Problem that comes back is said again.
 * Subscribed once per client and never dropped, so no reading is missed.
 */
function followReadings(queryClient: QueryClient) {
  const announcer = announcerOf(queryClient);
  if (announcer.following) return;
  announcer.following = true;
  queryClient.getQueryCache().subscribe((event) => {
    if (
      event.type !== 'updated' ||
      event.query.queryHash !== STATE_HASH ||
      event.action.type !== 'success'
    ) {
      return;
    }
    const data = queryClient.getQueryData<State>(STATE_KEY);
    if (data === undefined) return;
    const added = newProblems(announcer.keys, data.problems);
    announcer.keys = new Set(data.problems.map(problemKey));
    if (added.length === 0 && announcer.news === NOTHING_NEW) return;
    announcer.news =
      added.length === 0
        ? NOTHING_NEW
        : {
            added,
            states: new Map(
              Object.entries(data.servers).map(([name, server]) => [
                name,
                server.state,
              ]),
            ),
          };
    for (const listener of announcer.listeners) listener();
  });
}

/**
 * Says the Problems that appeared since the previous reading, in a polite
 * live region. The first reading and a Problem that goes away say nothing.
 */
function ProblemsAnnouncer() {
  const queryClient = useQueryClient();
  const subscribe = useCallback(
    (listener: () => void) => {
      followReadings(queryClient);
      const { listeners } = announcerOf(queryClient);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    [queryClient],
  );
  const news = useSyncExternalStore(
    subscribe,
    () => announcers.get(queryClient)?.news ?? NOTHING_NEW,
  );
  const t = useTexts();
  return (
    <output className="sr-only">
      {announcement(t, news.added, (name) => news.states.get(name))}
    </output>
  );
}

/** The global banner of every authenticated screen: the Problems (spec section 11.1), or « Gateway injoignable » in their place. */
export function GlobalBanner({
  state,
  unseen,
  unreachable,
}: {
  state: { data: State | undefined };
  unseen: SeenErrors['unseen'];
  unreachable: boolean;
}) {
  const navigate = useGuardedNavigate();
  const t = useTexts();
  const data = state.data;
  const announcer = <ProblemsAnnouncer />;
  if (unreachable) {
    return (
      <>
        {announcer}
        <Alert variant="destructive" role="alert">
          {t.problems.unreachable}
        </Alert>
      </>
    );
  }
  if (data === undefined) return announcer;

  const canOpen = ({ carrier }: Problem) =>
    carrier.kind === 'secret' ||
    (carrier.name !== undefined &&
      (carrier.kind === 'profile' ||
        (carrier.kind === 'entry' &&
          data.servers[carrier.name] !== undefined)));

  const open = ({ carrier }: Problem) => {
    const { name } = carrier;
    if (carrier.kind === 'secret') {
      navigate(
        '/secrets',
        name === undefined ? undefined : () => reveal(secretRowId(name)),
      );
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
    <>
      {announcer}
      <ProblemsBanner
        problems={data.problems}
        unseen={unseen}
        stateOf={(name) => data.servers[name]?.state}
        canOpen={canOpen}
        onOpen={open}
      />
    </>
  );
}
