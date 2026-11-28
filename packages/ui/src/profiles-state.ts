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
import { useCallback } from 'react';
import { useClock } from './action.tsx';
import { STATE_KEY, STATE_POLL_MS, stateShows } from './state-query.ts';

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

/** The fields a write changes; the others keep the Profile's current value. */
export type ProfileChange = Partial<
  Pick<
    Extract<ProfileAction, { kind: 'write' }>,
    'servers' | 'hide' | 'instructions'
  >
>;

export type ProfileAction =
  | { kind: 'create'; name: string }
  | {
      /** A whole Profile write: what is left out (instructions) is removed. */
      kind: 'write';
      name: string;
      servers: string[];
      hide: string[];
      instructions?: string;
      etag: string;
    }
  | { kind: 'delete'; name: string; etag: string }
  | { kind: 'default'; name: string; enabled: boolean };

async function perform(client: Client, action: ProfileAction) {
  if (action.kind === 'create') {
    await client.call(createProfileRoute, {
      body: { name: action.name, servers: [] },
    });
  } else if (action.kind === 'write') {
    await client.call(putProfileRoute, {
      params: { name: action.name },
      body: {
        servers: action.servers,
        hide: action.hide,
        ...(action.instructions !== undefined && {
          instructions: action.instructions,
        }),
      },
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
 * The Default Profile lives in `/api/state`, so its write goes on until the
 * state shows it: the controls never fall back on the old value.
 */
export function useProfileAction(client: Client) {
  const queryClient = useQueryClient();
  const clock = useClock();
  const { mutateAsync } = useMutation({
    mutationFn: (action: ProfileAction) => perform(client, action),
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: PROFILES_KEY }),
        queryClient.invalidateQueries({ queryKey: STATE_KEY }),
      ]),
  });
  return useCallback(
    async (action: ProfileAction) => {
      await mutateAsync(action);
      if (action.kind === 'default') {
        const { name, enabled } = action;
        await stateShows(queryClient, clock, (state) => {
          const current = state?.default_profile;
          return current?.name === name && current.enabled === enabled;
        });
      }
    },
    [mutateAsync, queryClient, clock],
  );
}
