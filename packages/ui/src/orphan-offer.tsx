import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Client } from '@umcp/contracts';
import { useEffect, useRef, useState } from 'react';
import {
  SECRETS_KEY,
  secretsQueryOptions,
  useDeleteSecret,
} from './admin-queries.ts';
import { Alert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import { ConfirmDialog } from './confirm-dialog.tsx';
import { secretResource } from './resource-keys.ts';
import { stateQueryOptions } from './state-query.ts';

/**
 * Offers to delete a Secret when the last entry that used it is gone (spec
 * section 10.4). Wherever the entry was removed, the Config reloads and the
 * Secrets are read again: a Secret that had entries and has none is offered.
 * A Secret that was already an orphan on arrival is flagged in its list only.
 */
export function OrphanOffer({ client }: { client: Client }) {
  const queryClient = useQueryClient();
  const loadedAt = useQuery(stateQueryOptions(client)).data?.config.loaded_at;
  const secrets = useQuery(secretsQueryOptions(client)).data;
  const [used, setUsed] = useState<ReadonlySet<string>>(() => new Set());
  const seenLoadedAt = useRef(loadedAt);
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    if (loadedAt === seenLoadedAt.current) return;
    seenLoadedAt.current = loadedAt;
    void queryClient.invalidateQueries({ queryKey: SECRETS_KEY });
  }, [loadedAt, queryClient]);

  // A Secret is offered for deletion only once an entry or a header of the
  // collector has used it. The set grows while rendering, the way React adjusts
  // state to new props.
  const newlyUsed = (secrets ?? []).filter(
    ({ name, entries, otel_headers: headers }) =>
      (entries.length > 0 || headers.length > 0) && !used.has(name),
  );
  if (newlyUsed.length > 0) {
    setUsed(new Set([...used, ...newlyUsed.map(({ name }) => name)]));
  }

  const offered = (secrets ?? []).filter(
    ({ name, state }) =>
      state === 'orphan' && used.has(name) && !kept.has(name),
  );
  if (offered.length === 0) return null;

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-2 px-4 pt-4">
      {offered.map(({ name }) => (
        <OrphanItem
          key={name}
          client={client}
          name={name}
          onKeep={() => setKept(new Set(kept).add(name))}
        />
      ))}
    </div>
  );
}

/** One offer: keep the Secret, or delete it once a dialog confirmed it. */
function OrphanItem({
  client,
  name,
  onKeep,
}: {
  client: Client;
  name: string;
  onKeep: () => void;
}) {
  const remove = useDeleteSecret(client);
  const [confirming, setConfirming] = useState(false);

  return (
    <>
      <Alert
        as="output"
        variant="warning"
        className="flex flex-wrap items-center gap-3"
      >
        <span>
          Plus aucune entrée n'utilise le Secret{' '}
          <span className="mono-inline font-medium">{name}</span>. Le supprimer
          ?
        </span>
        <span className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" onClick={onKeep}>
            Le garder
          </Button>
          <Button
            size="sm"
            variant="outline"
            aria-label={`Supprimer le Secret ${name}`}
            onClick={() => setConfirming(true)}
          >
            Supprimer
          </Button>
        </span>
      </Alert>
      {confirming && (
        <ConfirmDialog
          resourceKey={secretResource(name)}
          title={`Supprimer ${name} ?`}
          description={
            <p>
              Aucune entrée ne référence ce Secret. La valeur sera perdue : elle
              ne se relit pas.
            </p>
          }
          confirmLabel="Supprimer"
          failureText={`Impossible de supprimer ${name}.`}
          task={() => remove.mutateAsync(name)}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}
