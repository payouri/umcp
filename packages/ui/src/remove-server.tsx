import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type Client } from '@umcp/contracts';
import { Fragment } from 'react';
import { useInitialLoad } from './action.tsx';
import { Alert } from './components/ui/alert.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { ConfirmDialog } from './confirm-dialog.tsx';
import { serverResource } from './resource-keys.ts';
import {
  dropServerFromState,
  profilesQueryOptions,
  useRemoveServer,
} from './state-query.ts';

/** The Profiles that list `name`, and among them those it would leave empty. */
export function profilesTouched(
  profiles: ReadonlyArray<{ name: string; servers: readonly string[] }>,
  name: string,
) {
  const touched = profiles.filter(({ servers }) => servers.includes(name));
  return {
    touched: touched.map((profile) => profile.name),
    emptied: touched
      .filter(({ servers }) => servers.every((member) => member === name))
      .map((profile) => profile.name),
  };
}

/** Profile names, in mono, comma-separated (design.md: « La règle de la mono »). */
const list = (names: readonly string[]) =>
  names.map((name, index) => (
    <Fragment key={name}>
      {index > 0 && ', '}
      <span className="mono-inline">{name}</span>
    </Fragment>
  ));

const mono = (name: string) => <span className="mono-inline">{name}</span>;

/** « Retirer », with a confirmation that names the Profiles it changes (spec section 11.3). */
export function RemoveServer({
  client,
  name,
  onClose,
  onRemoved,
}: {
  client: Client;
  name: string;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const profiles = useQuery(profilesQueryOptions(client));
  const load = useInitialLoad(profiles.isPending);
  const remove = useRemoveServer(client);
  const queryClient = useQueryClient();
  const { touched, emptied } = profilesTouched(
    profiles.data?.profiles ?? [],
    name,
  );

  return (
    <ConfirmDialog
      resourceKey={serverResource(name)}
      title={<>Retirer {mono(name)} de la Config ?</>}
      description={
        <div aria-busy={load.busy} className="flex flex-col gap-2">
          {load.spinner && (
            <div className="flex justify-center">
              <Spinner className="size-5" />
            </div>
          )}
          {!load.busy && profiles.isError && (
            <Alert variant="destructive" role="alert">
              Impossible de lire les Profils : retrait refusé.
            </Alert>
          )}
          {!load.busy &&
            profiles.data !== undefined &&
            (touched.length === 0 ? (
              <p>Aucun Profil ne liste ce serveur.</p>
            ) : (
              <p>
                {touched.length > 1 ? 'Profils touchés' : 'Profil touché'} :{' '}
                {list(touched)}. Le serveur en sera retiré.
              </p>
            ))}
          {!load.busy && emptied.length > 0 && (
            <p className="font-medium text-(color:--card-foreground)">
              {emptied.length > 1 ? (
                <>Les Profils {list(emptied)} deviendront vides.</>
              ) : (
                <>Le Profil {list(emptied)} deviendra vide.</>
              )}
            </p>
          )}
        </div>
      }
      confirmLabel="Confirmer le retrait"
      held={load.busy || profiles.data === undefined}
      failureText={(error) =>
        error instanceof ApiError && error.status === 412
          ? `L'entrée ${name} a changé depuis que la page l'a lue. Réessayez.`
          : `Impossible de retirer ${name}.`
      }
      task={() => remove.mutateAsync(name)}
      // Navigate first: the cache edit then drops the row from a page that is
      // already leaving.
      onDone={() => {
        onRemoved();
        void dropServerFromState(queryClient, name);
      }}
      onClose={onClose}
    />
  );
}
