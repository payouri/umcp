import { useQuery } from '@tanstack/react-query';
import {
  ApiError,
  type Client,
  SECRET_NAME_PATTERN,
  type SecretInfo,
  type SecretState,
} from '@umcp/contracts';
import { type FormEvent, useState } from 'react';
import {
  secretsQueryOptions,
  useDeleteSecret,
  useWriteSecret,
} from './admin-queries.ts';
import { Alert } from './components/ui/alert.tsx';
import { Badge } from './components/ui/badge.tsx';
import { Button } from './components/ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from './components/ui/dialog.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { formatDate } from './format.ts';
import { Shell } from './shell.tsx';
import { ValueField } from './value-field.tsx';

const SECRET_STATE_LABELS: Record<SecretState, string> = {
  ok: 'OK',
  empty: 'Vide',
  orphan: 'Orphelin',
};

const SECRET_STATE_VARIANTS = {
  ok: 'success',
  empty: 'warning',
  orphan: 'warning',
} as const satisfies Record<SecretState, string>;

const secretRowId = (name: string) => `secret-${name}`;

function NewSecretForm({ client }: { client: Client }) {
  const write = useWriteSecret(client);
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const validName = SECRET_NAME_PATTERN.test(name);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!validName) return;
    write.mutate(
      { name, value },
      {
        onSuccess: () => {
          setName('');
          setValue('');
        },
      },
    );
  };

  return (
    <form
      onSubmit={submit}
      aria-label="Nouveau Secret"
      className="flex flex-col gap-3 rounded-xl border bg-(color:--card) p-4 md:flex-row md:items-end"
    >
      <div className="flex flex-1 flex-col gap-2">
        <Label htmlFor="new-secret-name">Nom du Secret</Label>
        <Input
          id="new-secret-name"
          autoComplete="off"
          spellCheck={false}
          placeholder="heroku/HEROKU_API_KEY"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="flex flex-1 flex-col gap-2">
        <Label htmlFor="new-secret-value">Valeur</Label>
        <ValueField
          id="new-secret-value"
          label="Valeur"
          value={value}
          onChange={setValue}
        />
      </div>
      <Button type="submit" disabled={!validName || write.isPending}>
        Enregistrer
      </Button>
      {write.isError && (
        <Alert variant="destructive" role="alert" className="md:basis-full">
          Impossible d'écrire {write.variables?.name}.
        </Alert>
      )}
    </form>
  );
}

function ReplaceForm({
  client,
  name,
  onDone,
}: {
  client: Client;
  name: string;
  onDone: () => void;
}) {
  const write = useWriteSecret(client);
  const [value, setValue] = useState('');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    write.mutate({ name, value }, { onSuccess: onDone });
  };

  return (
    <form
      onSubmit={submit}
      aria-label={`Remplacement de ${name}`}
      className="flex flex-col gap-2"
    >
      <ValueField
        id={`value-${name}`}
        label={`Nouvelle valeur de ${name}`}
        value={value}
        onChange={setValue}
      />
      {write.isError && (
        <Alert variant="destructive" role="alert">
          Impossible d'écrire {name}.
        </Alert>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={write.isPending}>
          Enregistrer
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          Annuler
        </Button>
      </div>
    </form>
  );
}

function SecretRow({
  client,
  secret,
  onDelete,
}: {
  client: Client;
  secret: SecretInfo;
  onDelete: (secret: SecretInfo) => void;
}) {
  const [replacing, setReplacing] = useState(false);
  return (
    <li
      id={secretRowId(secret.name)}
      className="flex flex-col gap-3 rounded-xl border bg-(color:--card) p-4 text-(color:--card-foreground)"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="min-w-0 truncate font-medium">{secret.name}</h3>
        <Badge variant={SECRET_STATE_VARIANTS[secret.state]}>
          {SECRET_STATE_LABELS[secret.state]}
        </Badge>
        <div className="ml-auto flex gap-2">
          <Button
            variant="outline"
            size="sm"
            aria-label={`Remplacer la valeur de ${secret.name}`}
            onClick={() => setReplacing(!replacing)}
          >
            Remplacer la valeur
          </Button>
          <Button
            variant="outline"
            size="sm"
            aria-label={`Supprimer ${secret.name}`}
            onClick={() => onDelete(secret)}
          >
            Supprimer
          </Button>
        </div>
      </div>
      <dl className="grid gap-3 text-sm md:grid-cols-3">
        <div className="flex flex-col">
          <dt className="text-xs text-(color:--muted-foreground)">Créé</dt>
          <dd>{formatDate(secret.created_at)}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-(color:--muted-foreground)">Modifié</dt>
          <dd>{formatDate(secret.updated_at)}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-(color:--muted-foreground)">Entrées</dt>
          <dd>
            {secret.entries.length === 0 ? '—' : secret.entries.join(', ')}
          </dd>
        </div>
      </dl>
      {secret.state === 'orphan' && (
        <p className="text-sm text-(color:--warning-foreground)">
          Aucune entrée ne référence ce Secret. Vous pouvez le supprimer.
        </p>
      )}
      {replacing && (
        <ReplaceForm
          client={client}
          name={secret.name}
          onDone={() => setReplacing(false)}
        />
      )}
    </li>
  );
}

/** Deleting a referenced Secret is confirmed with the entries it breaks in view. */
function DeleteDialog({
  client,
  secret,
  onClose,
}: {
  client: Client;
  secret: SecretInfo | undefined;
  onClose: () => void;
}) {
  const remove = useDeleteSecret(client);
  return (
    <Dialog
      open={secret !== undefined}
      onOpenChange={(open) => !open && onClose()}
    >
      <DialogContent>
        {secret !== undefined && (
          <>
            <DialogTitle>Supprimer {secret.name} ?</DialogTitle>
            <DialogDescription asChild>
              <div>
                {secret.entries.length === 0 ? (
                  <p>Aucune entrée ne référence ce Secret.</p>
                ) : (
                  <>
                    <p>
                      Ces entrées passeront en Config manquante (config_missing)
                      :
                    </p>
                    <ul className="mt-2 list-disc pl-5">
                      {secret.entries.map((entry) => (
                        <li key={entry}>{entry}</li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            </DialogDescription>
            {remove.isError && (
              <Alert variant="destructive" role="alert">
                Impossible de supprimer {secret.name}.
              </Alert>
            )}
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>
                Annuler
              </Button>
              <Button
                variant="destructive"
                disabled={remove.isPending}
                onClick={() =>
                  remove.mutate(secret.name, { onSuccess: onClose })
                }
              >
                Supprimer
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function SecretsPage({
  client,
  onLogout,
}: {
  client: Client;
  onLogout: () => void;
}) {
  const secrets = useQuery(secretsQueryOptions(client));
  const [deleting, setDeleting] = useState<SecretInfo>();
  const vaultClosed =
    secrets.error instanceof ApiError && secrets.error.status === 503;

  return (
    <Shell client={client} onLogout={onLogout}>
      <section aria-labelledby="secrets-title" className="flex flex-col gap-3">
        <h2 id="secrets-title" className="text-lg font-semibold">
          Secrets
        </h2>
        <p className="text-sm text-(color:--muted-foreground)">
          Une valeur s'écrit et ne se relit jamais, pas même en aperçu.
        </p>
        <NewSecretForm client={client} />
        {secrets.isPending && (
          <p className="text-sm text-(color:--muted-foreground)">Chargement…</p>
        )}
        {secrets.isError && (
          <Alert variant="destructive" role="alert">
            {vaultClosed
              ? 'Le Coffre ne s’ouvre pas : la clé maître ne correspond pas à son fichier.'
              : 'Impossible de lire les Secrets.'}
          </Alert>
        )}
        {secrets.data?.length === 0 && (
          <p className="text-sm text-(color:--muted-foreground)">
            Aucun Secret dans le Coffre.
          </p>
        )}
        <ul className="flex flex-col gap-3">
          {secrets.data?.map((secret) => (
            <SecretRow
              key={secret.name}
              client={client}
              secret={secret}
              onDelete={setDeleting}
            />
          ))}
        </ul>
      </section>
      <DeleteDialog
        client={client}
        secret={deleting}
        onClose={() => setDeleting(undefined)}
      />
    </Shell>
  );
}
