import {
  queryOptions,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import {
  type Client,
  createProfileRoute,
  deleteProfileRoute,
  listProfilesRoute,
  putDefaultProfileRoute,
  putProfileRoute,
} from '@umcp/contracts';
import { STATE_KEY, STATE_POLL_MS } from './state-query.ts';

export const PROFILES_KEY = ['profiles'] as const;

/**
 * `/api/profiles`, polled with the state: a Config edited elsewhere changes
 * the list, and a hidden tab does not poll.
 */
export function profilesQueryOptions(client: Client) {
  return queryOptions({
    queryKey: PROFILES_KEY,
    queryFn: () => client.call(listProfilesRoute),
    refetchInterval: STATE_POLL_MS,
    refetchIntervalInBackground: false,
  });
}

export type ProfileAction =
  | { kind: 'create'; name: string }
  | { kind: 'members'; name: string; servers: string[]; etag: string }
  | { kind: 'delete'; name: string; etag: string }
  | { kind: 'default'; name: string; enabled: boolean };

async function perform(client: Client, action: ProfileAction) {
  if (action.kind === 'create') {
    await client.call(createProfileRoute, {
      body: { name: action.name, servers: [] },
    });
  } else if (action.kind === 'members') {
    await client.call(putProfileRoute, {
      params: { name: action.name },
      body: { servers: action.servers },
      headers: { 'if-match': `"${action.etag}"` },
    });
  } else if (action.kind === 'delete') {
    await client.call(deleteProfileRoute, {
      params: { name: action.name },
      headers: { 'if-match': `"${action.etag}"` },
    });
  } else {
    await client.call(putDefaultProfileRoute, {
      body: { name: action.name, enabled: action.enabled },
    });
  }
}

/**
 * One write on the Profiles, then fresh Profiles and state whatever came of
 * it: a refused write (412 when the list moved on) shows the list as it is.
 */
export function useProfileAction(client: Client) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (action: ProfileAction) => perform(client, action),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: PROFILES_KEY }),
        queryClient.invalidateQueries({ queryKey: STATE_KEY }),
      ]),
  });
}
