import { ApiError, type Client } from '@umcp/contracts';
import { useState } from 'react';
import { useResource } from './action.tsx';
import { fr } from './i18n/fr/index.ts';
import { type ProfileAction, useProfileAction } from './profiles-state.ts';
import { type ProfileLabel, profilesResource } from './resource-keys.ts';
import { ConfigNotReloaded } from './state-query.ts';

/** What the operator reads after a refused write: a stale list, or a plain failure. */
export function failureText(error: unknown): string {
  if (error instanceof ConfigNotReloaded) return fr.common.configNotReloaded;
  if (error instanceof ApiError && error.status === 412) {
    return 'Le Profil a changé entre-temps : la liste est relue.';
  }
  if (error instanceof ApiError && error.status === 409) {
    return 'Un Profil porte déjà ce nom, ou le fichier de Config est en erreur.';
  }
  return "L'écriture a échoué. La liste est relue.";
}

/**
 * The writes on the Profiles, shared by the dashboard and the page of a
 * Profile: one resource, so one action blocks every control of both.
 */
export function useProfileWrites(client: Client) {
  const write = useProfileAction(client);
  const resource = useResource(profilesResource);
  const [failure, setFailure] = useState<{ error: unknown }>();

  const perform = (
    label: ProfileLabel,
    action: ProfileAction,
    done?: () => void,
    /** Takes a failure a field explains: when it returns true, no alert shows. */
    shownByField?: (error: unknown) => boolean,
  ) => {
    void resource.run(() => write(action), {
      label,
      onStart: () => setFailure(undefined),
      onSuccess: () => done?.(),
      onError: (error) => {
        if (shownByField?.(error) !== true) setFailure({ error });
      },
    });
  };

  return { resource, failure, setFailure, perform };
}
