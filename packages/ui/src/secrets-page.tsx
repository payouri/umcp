import { useQuery } from '@tanstack/react-query';
import {
  ApiError,
  type Client,
  type SecretInfo,
  type SecretState,
} from '@umcp/contracts';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import {
  type Resource,
  ResourceScope,
  useInitialLoad,
  useResource,
} from './action.tsx';
import {
  secretsQueryOptions,
  useDeleteSecret,
  useWriteSecret,
} from './admin-queries.ts';
import { Alert, DismissibleAlert } from './components/ui/alert.tsx';
import { Badge } from './components/ui/badge.tsx';
import { Button } from './components/ui/button.tsx';
import { FieldMessage } from './components/ui/field-help.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { ConfirmDialog } from './confirm-dialog.tsx';
import { messageProps } from './field-state.ts';
import { useErrorFocus } from './focus.ts';
import { formatDate } from './format.ts';
import { fr } from './i18n/fr/index.ts';
import { nameFault, nameHelp, SECRET_NAME_RULE } from './name-fault.ts';
import { PageTitle } from './page-title.tsx';
import { type SecretLabel, secretResource } from './resource-keys.ts';
import { secretRowId } from './secret-row-id.ts';
import { Shell } from './shell.tsx';
import { stateQueryOptions } from './state-query.ts';
import { ValueField } from './value-field.tsx';

const SECRET_STATE_LABELS: Record<SecretState, string> = {
  ok: 'OK',
  empty: 'Vide',
  orphan: 'Inutilisé',
};

const SECRET_STATE_VARIANTS = {
  ok: 'success',
  empty: 'warning',
  orphan: 'idle',
} as const satisfies Record<SecretState, string>;

function NewSecretForm({
  client,
  existing,
  onSaved,
}: {
  client: Client;
  /** The names in the Vault: writing one of them replaces its value. */
  existing: readonly string[];
  onSaved: (name: string | undefined) => void;
}) {
  const write = useWriteSecret(client);
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [failed, setFailed] = useState<string>();
  const resource = useResource(secretResource(name));
  // An empty field is not an error until it is sent.
  const [nameMissing, setNameMissing] = useState(false);
  const { container, focusError } = useErrorFocus<HTMLFormElement>();
  const missingError = nameMissing ? 'Donnez un nom au Secret.' : undefined;
  const nameError =
    name === '' ? missingError : nameFault(fr, name, SECRET_NAME_RULE);
  const taken = existing.includes(name);
  // The list is read again before the field clears: without what was true at
  // the start, the name just created would read as taken.
  const [takenAtStart, setTakenAtStart] = useState(false);
  const replaces = resource.working('create') ? takenAtStart : taken;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name === '' || nameError !== undefined) {
      setNameMissing(name === '');
      focusError();
      return;
    }
    void resource.run(() => write.mutateAsync({ name, value }), {
      label: 'create',
      onStart: () => {
        setTakenAtStart(taken);
        setFailed(undefined);
        onSaved(undefined);
      },
      onSuccess: () => {
        onSaved(name);
        setName('');
        setValue('');
      },
      onError: () => setFailed(name),
    });
  };

  return (
    <ResourceScope resource={resource}>
      <form
        ref={container}
        onSubmit={submit}
        aria-label="Nouveau Secret"
        className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4"
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-start">
          <div className="flex flex-1 flex-col gap-2">
            <Label htmlFor="new-secret-name">Nom du Secret</Label>
            <Input
              id="new-secret-name"
              className="mono-inline"
              {...messageProps('new-secret-name', nameError)}
              autoComplete="off"
              spellCheck={false}
              placeholder="heroku/HEROKU_API_KEY"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setNameMissing(false);
              }}
            />
            <FieldMessage
              fieldId="new-secret-name"
              error={nameError}
              warning={
                replaces
                  ? 'Ce Secret existe déjà : enregistrer remplacera sa valeur.'
                  : undefined
              }
              help={nameHelp(fr, SECRET_NAME_RULE)}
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
          <Button
            type="submit"
            working={resource.working('create')}
            className="md:mt-7"
          >
            Enregistrer
          </Button>
        </div>
        {failed !== undefined && (
          <DismissibleAlert
            label={`Fermer l'erreur d'écriture de ${failed}`}
            onDismiss={() => setFailed(undefined)}
          >
            Impossible d'écrire {failed}.
          </DismissibleAlert>
        )}
      </form>
    </ResourceScope>
  );
}

function ReplaceForm({
  client,
  name,
  resource,
  onSaved,
  onDone,
}: {
  client: Client;
  name: string;
  resource: Resource<SecretLabel>;
  onSaved: (name: string | undefined) => void;
  onDone: () => void;
}) {
  const write = useWriteSecret(client);
  const [value, setValue] = useState('');
  const [failed, setFailed] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setFailed(false);
    void resource.run(() => write.mutateAsync({ name, value }), {
      label: 'replace',
      onStart: () => onSaved(undefined),
      onSuccess: () => {
        onSaved(name);
        setValue('');
        onDone();
      },
      onError: () => setFailed(true),
    });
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
      {failed && (
        <DismissibleAlert
          label={`Fermer l'erreur d'écriture de ${name}`}
          onDismiss={() => setFailed(false)}
        >
          Impossible d'écrire {name}.
        </DismissibleAlert>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" working={resource.working('replace')}>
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
  tooShort,
  created,
  onSaved,
  onDelete,
}: {
  client: Client;
  secret: SecretInfo;
  /** The state carries a Problem for this Secret: its value is short. */
  tooShort: boolean;
  /** Just created from the form: the card scrolls into view. */
  created: boolean;
  onSaved: (name: string | undefined) => void;
  onDelete: (secret: SecretInfo) => void;
}) {
  const [replacing, setReplacing] = useState(false);
  const resource = useResource(secretResource(secret.name));
  const row = useRef<HTMLLIElement>(null);
  const replaceButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (created) row.current?.scrollIntoView?.({ block: 'nearest' });
  }, [created]);
  return (
    <ResourceScope resource={resource}>
      <li
        ref={row}
        id={secretRowId(secret.name)}
        tabIndex={-1}
        className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4 text-(color:--card-foreground) outline-none focus:outline-2 focus:-outline-offset-2 focus:outline-(color:--ring)"
      >
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="min-w-0 truncate mono-inline font-medium">
            {secret.name}
          </h2>
          <Badge variant={SECRET_STATE_VARIANTS[secret.state]}>
            {SECRET_STATE_LABELS[secret.state]}
          </Badge>
          <div className="ml-auto flex gap-2">
            <Button
              ref={replaceButton}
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
            <dd
              className={
                secret.entries.length === 0 ? undefined : 'mono-inline'
              }
            >
              {secret.entries.length === 0 ? '—' : secret.entries.join(', ')}
            </dd>
          </div>
        </dl>
        {secret.otel_headers.length > 0 && (
          <p className="text-sm text-(color:--muted-foreground)">
            Envoyé avec les logs et les traces dans{' '}
            <OtelHeaders headers={secret.otel_headers} />.
          </p>
        )}
        {secret.state === 'orphan' && (
          <p className="text-sm text-(color:--muted-foreground)">
            Aucune entrée ne l'utilise encore.
          </p>
        )}
        {tooShort && (
          <p className="text-sm text-(color:--warning-foreground)">
            {fr.problems.secretTooShort.charAt(0).toUpperCase()}
            {fr.problems.secretTooShort.slice(1)}.
          </p>
        )}
        {replacing && (
          <ReplaceForm
            client={client}
            name={secret.name}
            resource={resource}
            onSaved={onSaved}
            onDone={() => {
              setReplacing(false);
              replaceButton.current?.focus();
            }}
          />
        )}
      </li>
    </ResourceScope>
  );
}

/** Which headers of the collector a Secret fills, in a sentence. */
function OtelHeaders({ headers }: { headers: readonly string[] }) {
  return (
    <>
      {headers.length > 1 ? 'les en-têtes' : 'l’en-tête'}{' '}
      <span className="mono-inline wrap-anywhere">{headers.join(', ')}</span> du
      Collecteur
    </>
  );
}

/** Deleting a referenced Secret is confirmed with the entries it breaks in view. */
function DeleteDialog({
  client,
  secret,
  onClose,
}: {
  client: Client;
  secret: SecretInfo;
  onClose: () => void;
}) {
  const remove = useDeleteSecret(client);
  const { name, entries, otel_headers: headers } = secret;
  return (
    <ConfirmDialog
      resourceKey={secretResource(name)}
      title={`Supprimer ${name} ?`}
      description={
        entries.length === 0 && headers.length === 0 ? (
          <p>Aucune entrée ne référence ce Secret.</p>
        ) : (
          <>
            {entries.length > 0 && (
              <>
                <p>
                  Ces entrées passeront en Config manquante : leur serveur ne se
                  lancera plus.
                </p>
                <ul className="mt-2 list-disc pl-5">
                  {entries.map((entry) => (
                    <li key={entry}>{entry}</li>
                  ))}
                </ul>
              </>
            )}
            {headers.length > 0 && (
              <p className={entries.length > 0 ? 'mt-2' : undefined}>
                L’export des logs et des traces s’arrêtera : ce Secret remplit{' '}
                <OtelHeaders headers={headers} />.
              </p>
            )}
          </>
        )
      }
      confirmLabel="Supprimer"
      failureText={`Impossible de supprimer ${name}.`}
      task={() => remove.mutateAsync(name)}
      onClose={onClose}
    />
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
  const load = useInitialLoad(secrets.isPending);
  const [deleting, setDeleting] = useState<SecretInfo>();
  const [saved, setSaved] = useState<string>();
  const [created, setCreated] = useState<string>();
  const problems = useQuery(stateQueryOptions(client)).data?.problems ?? [];
  const tooShort = new Set(
    problems.flatMap(({ code, carrier }) =>
      code === 'secret_too_short' &&
      carrier.kind === 'secret' &&
      carrier.name !== undefined
        ? [carrier.name]
        : [],
    ),
  );
  const vaultClosed =
    secrets.error instanceof ApiError && secrets.error.status === 503;

  return (
    <Shell client={client} onLogout={onLogout}>
      <section
        aria-labelledby="secrets-title"
        aria-busy={load.busy}
        className="flex flex-col gap-3"
      >
        <PageTitle id="secrets-title" title="Secrets" />
        <p className="text-sm text-(color:--muted-foreground)">
          Le Coffre est le stockage chiffré où le Gateway garde les Secrets. Une
          valeur s'écrit et ne se relit jamais, pas même en aperçu.
        </p>
        <NewSecretForm
          client={client}
          existing={secrets.data?.map(({ name }) => name) ?? []}
          onSaved={(name) => {
            setSaved(name);
            setCreated(name);
          }}
        />
        <output className="sr-only">
          {saved === undefined ? '' : `Secret ${saved} enregistré.`}
        </output>
        {load.spinner && (
          <div className="flex justify-center py-8">
            <Spinner className="size-6" />
          </div>
        )}
        {secrets.isError && (
          <Alert variant="destructive" role="alert">
            {vaultClosed
              ? 'Le Coffre ne s’ouvre pas : la clé maître ne correspond pas à son fichier.'
              : 'Impossible de lire les Secrets.'}
          </Alert>
        )}
        {!load.busy && secrets.data?.length === 0 && (
          <p className="text-sm text-(color:--muted-foreground)">
            Aucun Secret dans le Coffre.
          </p>
        )}
        <ul className="flex flex-col gap-3">
          {(load.busy ? undefined : secrets.data)?.map((secret) => (
            <SecretRow
              key={secret.name}
              client={client}
              secret={secret}
              tooShort={tooShort.has(secret.name)}
              created={created === secret.name}
              onSaved={setSaved}
              onDelete={setDeleting}
            />
          ))}
        </ul>
      </section>
      {deleting !== undefined && (
        <DeleteDialog
          key={deleting.name}
          client={client}
          secret={deleting}
          onClose={() => setDeleting(undefined)}
        />
      )}
    </Shell>
  );
}
