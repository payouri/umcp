import {
  keepPreviousData,
  type QueryClient,
  type QueryKey,
  queryOptions,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import {
  acceptVersionRoute,
  type Client,
  checkVersionsRoute,
  deleteServerRoute,
  getServerRoute,
  listProfilesRoute,
  patchServerRoute,
  restartServerRoute,
  type State,
  serverErrorsRoute,
  stateRoute,
  stopServerRoute,
  type Update,
} from '@umcp/contracts';
import { useCallback } from 'react';
import { type Clock, useClock } from './action.tsx';

export const STATE_KEY = ['state'] as const;

export const STATE_POLL_MS = 2000;

/**
 * `/api/state`, polled every 2 s. A hidden tab does not poll: TanStack Query
 * stops background intervals unless `refetchIntervalInBackground` says so.
 */
export function stateQueryOptions(client: Client) {
  return queryOptions({
    queryKey: STATE_KEY,
    queryFn: () => client.call(stateRoute),
    refetchInterval: STATE_POLL_MS,
    refetchIntervalInBackground: false,
  });
}

export type ServerAction = {
  name: string;
  kind: 'restart' | 'stop' | 'enable' | 'disable';
};

async function perform(client: Client, { name, kind }: ServerAction) {
  const params = { name };
  if (kind === 'restart') {
    await client.call(restartServerRoute, { params });
  } else if (kind === 'stop') {
    await client.call(stopServerRoute, { params });
  } else {
    const { headers } = await client.callWithHeaders(getServerRoute, {
      params,
    });
    const etag = headers.get('etag');
    await client.call(patchServerRoute, {
      params,
      body: { disabled: kind === 'disable' },
      headers: etag === null ? {} : { 'if-match': etag },
    });
  }
}

/** How long a write waits for the Config to reload before it lets go. */
const RELOAD_WAIT_MS = 10_000;

/** The write was made, but `/api/state` did not show it before the wait ran out. */
export class ConfigNotReloaded extends Error {
  constructor() {
    super('The Config did not reload in time.');
  }
}

export const CONFIG_NOT_RELOADED_TEXT =
  "L'écriture est faite, mais la Config ne s'est pas rechargée à temps.";

/** What `/api/state` must show before a write counts as done. */
export type StateCheck = (state: State | undefined) => boolean;

/**
 * Resolves once `/api/state` shows what the write put in the Config, and
 * rejects with `ConfigNotReloaded` when the wait runs out first. The Gateway
 * reloads the Config after the write answers, so the first read still brings
 * the old value: the poll brings the new one.
 */
function stateShows(
  queryClient: QueryClient,
  clock: Clock,
  reached: StateCheck,
): Promise<void> {
  const shown = () => reached(queryClient.getQueryData<State>(STATE_KEY));
  return new Promise((resolve, reject) => {
    if (shown()) {
      resolve();
      return;
    }
    const finish = (seen: boolean) => {
      unsubscribe();
      clock.clearTimeout(giveUp);
      if (seen) resolve();
      else reject(new ConfigNotReloaded());
    };
    const unsubscribe = queryClient.getQueryCache().subscribe(() => {
      if (shown()) finish(true);
    });
    const giveUp = clock.setTimeout(() => finish(false), RELOAD_WAIT_MS);
  });
}

const STATE_INVALIDATES: readonly QueryKey[] = [STATE_KEY];

/**
 * The sequence every write to the Gateway follows: the write, then a fresh
 * read of each `invalidates` key whatever came of it, then, when `shows`
 * gives a check for this input, a wait until `/api/state` shows the write.
 * Returns the function to hand to `run`. Each call is its own mutation, so
 * two writes can go at once. `write` and `shows` must be stable across
 * renders (module-level or `useCallback`), or the returned function changes
 * with them.
 */
export function useStateWrite<I>({
  write,
  shows,
  invalidates = STATE_INVALIDATES,
}: {
  write: (input: I) => Promise<unknown>;
  shows: (input: I) => StateCheck | undefined;
  invalidates?: readonly QueryKey[];
}) {
  const queryClient = useQueryClient();
  const clock = useClock();
  const { mutateAsync } = useMutation({
    mutationFn: write,
    onSettled: () =>
      Promise.all(
        invalidates.map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      ),
  });
  return useCallback(
    async (input: I) => {
      await mutateAsync(input);
      const check = shows(input);
      if (check !== undefined) await stateShows(queryClient, clock, check);
    },
    [mutateAsync, queryClient, clock, shows],
  );
}

function serverShows({ name, kind }: ServerAction): StateCheck | undefined {
  if (kind !== 'enable' && kind !== 'disable') return undefined;
  // An `invalid` entry never shows as `disabled`: the write is in the
  // Config all the same, and the entry's Problem says why it cannot run.
  return (state) => {
    const server = state?.servers[name];
    return (
      server === undefined ||
      server.state === 'invalid' ||
      (server.state === 'disabled') === (kind === 'disable')
    );
  };
}

/**
 * An action on one server, then a fresh `/api/state` whatever came of it. A
 * toggle goes on until the state shows the new value, so the Switch never
 * falls back on the old one before it flips. Each call is its own mutation:
 * two servers can act at once.
 */
export function useServerAction(client: Client) {
  const write = useCallback(
    (action: ServerAction) => perform(client, action),
    [client],
  );
  return useStateWrite({ write, shows: serverShows });
}

/**
 * The registries are asked now, then a fresh `/api/state` brings the proposals.
 * The call settles once that state is read.
 */
export function useCheckVersions(client: Client) {
  const queryClient = useQueryClient();
  const { mutateAsync } = useMutation({
    mutationFn: () => client.call(checkVersionsRoute),
    onSettled: () => queryClient.invalidateQueries({ queryKey: STATE_KEY }),
  });
  return useCallback(async () => {
    await mutateAsync();
  }, [mutateAsync]);
}

/**
 * Accepts the version an update offers: every entry that follows it moves.
 * Each call is its own mutation, so two updates can be accepted at once. The
 * proposals come from the Config, which reloads after the write answers: the
 * call goes on until `/api/state` stops offering the old version, so the row
 * never comes back with the same proposal.
 */
export function useAcceptVersion(client: Client) {
  const write = useCallback(
    ({ registry, package: name, latest }: Update) =>
      client.call(acceptVersionRoute, {
        params: { registry, package: name },
        body: { version: latest },
      }),
    [client],
  );
  return useStateWrite({ write, shows: acceptShows });
}

function acceptShows(update: Update): StateCheck {
  return (state) =>
    !(state?.updates ?? []).some(
      ({ registry, package: name, current }) =>
        registry === update.registry &&
        name === update.package &&
        current === update.current,
    );
}

/**
 * The Runtime errors of a server. `lastSeq` is in the key: a new error in
 * `/api/state` makes the list fetch again, and the old list stays up meanwhile.
 */
export function errorsQueryOptions(
  client: Client,
  name: string,
  lastSeq: number,
) {
  return queryOptions({
    queryKey: ['errors', name, lastSeq],
    queryFn: () => client.call(serverErrorsRoute, { params: { name } }),
    placeholderData: keepPreviousData,
  });
}

export const PROFILES_KEY = ['profiles'] as const;

export function profilesQueryOptions(client: Client) {
  return queryOptions({
    queryKey: PROFILES_KEY,
    queryFn: () => client.call(listProfilesRoute),
  });
}

/** Removes an entry, with the ETag it is read with: a change made since refuses the write. */
export function useRemoveServer(client: Client) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      const params = { name };
      const { headers } = await client.callWithHeaders(getServerRoute, {
        params,
      });
      const etag = headers.get('etag');
      await client.call(deleteServerRoute, {
        params,
        headers: etag === null ? {} : { 'if-match': etag },
      });
    },
    onSettled: (_data, error) =>
      Promise.all([
        error === null
          ? undefined
          : queryClient.invalidateQueries({ queryKey: STATE_KEY }),
        queryClient.invalidateQueries({ queryKey: PROFILES_KEY }),
      ]),
  });
}

/**
 * Drops a removed entry from the cached state. The Gateway reloads the Config
 * after the DELETE answers, so a refetch now would bring the entry back: the
 * poll takes over from here. Called once the removal has been shown, because
 * dropping the entry unmounts the detail page.
 */
export async function dropServerFromState(
  queryClient: QueryClient,
  name: string,
) {
  await queryClient.cancelQueries({ queryKey: STATE_KEY });
  queryClient.setQueryData<State>(STATE_KEY, (state) => {
    if (state === undefined || !(name in state.servers)) {
      return state;
    }
    const { [name]: _removed, ...servers } = state.servers;
    return { ...state, servers };
  });
}
