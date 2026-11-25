import {
  keepPreviousData,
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

/** An action on one server, then a fresh `/api/state` whatever came of it. */
export function useServerAction(client: Client) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: ServerAction) => perform(client, action),
    onSettled: () => queryClient.invalidateQueries({ queryKey: STATE_KEY }),
  });
}

/** The registries are asked now, then a fresh `/api/state` brings the proposals. */
export function useCheckVersions(client: Client) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => client.call(checkVersionsRoute),
    onSettled: () => queryClient.invalidateQueries({ queryKey: STATE_KEY }),
  });
}

/** Accepts the version an update offers: every entry that follows it moves. */
export function useAcceptVersion(client: Client) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ registry, package: name, latest }: Update) =>
      client.call(acceptVersionRoute, {
        params: { registry, package: name },
        body: { version: latest },
      }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: STATE_KEY }),
  });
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
export function useRemoveServer(client: Client, onRemoved: () => void) {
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
    // The gateway reloads the Config after the DELETE answers, so a refetch now
    // would bring the entry back: on success the poll takes over.
    onSuccess: async (_data, name) => {
      // Before the cache edit: dropping the entry unmounts the detail page, and
      // a callback passed to `mutate` would then never run.
      onRemoved();
      await queryClient.cancelQueries({ queryKey: STATE_KEY });
      queryClient.setQueryData<State>(STATE_KEY, (state) => {
        if (state === undefined || !(name in state.servers)) {
          return state;
        }
        const { [name]: _removed, ...servers } = state.servers;
        return { ...state, servers };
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
