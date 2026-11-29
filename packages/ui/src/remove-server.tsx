import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, type Client } from '@umcp/contracts';
import { Fragment, useState } from 'react';
import { ResourceScope, useInitialLoad, useResource } from './action.tsx';
import { Alert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import { Spinner } from './components/ui/spinner.tsx';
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
  onCancel,
  onRemoved,
}: {
  client: Client;
  name: string;
  onCancel: () => void;
  onRemoved: () => void;
}) {
  const profiles = useQuery(profilesQueryOptions(client));
  const load = useInitialLoad(profiles.isPending);
  const remove = useRemoveServer(client);
  const queryClient = useQueryClient();
  const resource = useResource(serverResource(name));
  const [failure, setFailure] = useState<{ conflict: boolean }>();
  const { touched, emptied } = profilesTouched(
    profiles.data?.profiles ?? [],
    name,
  );

  const confirm = () => {
    setFailure(undefined);
    void resource.run(() => remove.mutateAsync(name), {
      label: 'remove',
      // Once the indicator is done: navigate first, the cache edit then drops
      // the row from a page that is already leaving.
      onSuccess: () => {
        onRemoved();
        void dropServerFromState(queryClient, name);
      },
      onError: (error) =>
        setFailure({
          conflict: error instanceof ApiError && error.status === 412,
        }),
    });
  };

  return (
    <ResourceScope resource={resource}>
      <Alert
        variant="warning"
        role="alertdialog"
        aria-label={`Retirer ${name}`}
        className="flex flex-col gap-3"
      >
        <p className="font-medium">Retirer {mono(name)} de la Config ?</p>
        {load.spinner && (
          <div className="flex justify-center">
            <Spinner className="size-5" />
          </div>
        )}
        {!load.busy && profiles.isError && (
          <p role="alert">Impossible de lire les Profils : retrait refusé.</p>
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
          <p className="font-medium">
            {emptied.length > 1 ? (
              <>Les Profils {list(emptied)} deviendront vides.</>
            ) : (
              <>Le Profil {list(emptied)} deviendra vide.</>
            )}
          </p>
        )}
        {failure !== undefined && (
          <Alert variant="destructive" role="alert">
            {failure.conflict
              ? `L'entrée ${name} a changé depuis que la page l'a lue. Réessayez.`
              : `Impossible de retirer ${name}.`}
          </Alert>
        )}
        <div className="flex gap-2">
          <Button
            variant="destructive"
            size="sm"
            working={resource.working('remove')}
            disabled={profiles.data === undefined}
            onClick={confirm}
          >
            Confirmer le retrait
          </Button>
          <Button variant="outline" size="sm" onClick={onCancel}>
            Annuler
          </Button>
        </div>
      </Alert>
    </ResourceScope>
  );
}
