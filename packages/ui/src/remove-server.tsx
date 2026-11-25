import { useQuery } from '@tanstack/react-query';
import { ApiError, type Client } from '@umcp/contracts';
import { Alert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import { profilesQueryOptions, useRemoveServer } from './state-query.ts';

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

const list = (names: readonly string[]) => names.join(', ');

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
  const remove = useRemoveServer(client, onRemoved);
  const { touched, emptied } = profilesTouched(
    profiles.data?.profiles ?? [],
    name,
  );

  return (
    <Alert
      variant="warning"
      role="alertdialog"
      aria-label={`Retirer ${name}`}
      className="flex flex-col gap-3"
    >
      <p className="font-medium">Retirer {name} de la Config ?</p>
      {profiles.isPending && <p>Chargement des Profils…</p>}
      {profiles.isError && (
        <p role="alert">Impossible de lire les Profils : retrait refusé.</p>
      )}
      {profiles.data !== undefined &&
        (touched.length === 0 ? (
          <p>Aucun Profil ne liste ce serveur.</p>
        ) : (
          <p>
            {touched.length > 1 ? 'Profils touchés' : 'Profil touché'} :{' '}
            {list(touched)}. Le serveur en sera retiré.
          </p>
        ))}
      {emptied.length > 0 && (
        <p className="font-medium">
          {emptied.length > 1
            ? `Les Profils ${list(emptied)} deviendront vides.`
            : `Le Profil ${list(emptied)} deviendra vide.`}
        </p>
      )}
      {remove.isError && (
        <p role="alert">
          {remove.error instanceof ApiError && remove.error.status === 412
            ? `L'entrée ${name} a changé depuis que la page l'a lue. Réessayez.`
            : `Impossible de retirer ${name}.`}
        </p>
      )}
      <div className="flex gap-2">
        <Button
          variant="destructive"
          size="sm"
          disabled={profiles.data === undefined || remove.isPending}
          onClick={() => remove.mutate(name)}
        >
          Confirmer le retrait
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={remove.isPending}
          onClick={onCancel}
        >
          Annuler
        </Button>
      </div>
    </Alert>
  );
}
