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
import { useLanguage, useTexts } from './i18n/context.tsx';
import { nameFault, nameHelp, SECRET_NAME_RULE } from './name-fault.ts';
import { PageTitle } from './page-title.tsx';
import { type SecretLabel, secretResource } from './resource-keys.ts';
import { secretRowId } from './secret-row-id.ts';
import { Shell } from './shell.tsx';
import { stateQueryOptions } from './state-query.ts';
import { ValueField } from './value-field.tsx';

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
  const t = useTexts();
  const write = useWriteSecret(client);
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [failed, setFailed] = useState<string>();
  const resource = useResource(secretResource(name));
  // An empty field is not an error until it is sent.
  const [nameMissing, setNameMissing] = useState(false);
  const { container, focusError } = useErrorFocus<HTMLFormElement>();
  const missingError = nameMissing ? t.secrets.nameMissing : undefined;
  const nameError =
    name === '' ? missingError : nameFault(t, name, SECRET_NAME_RULE);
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
        aria-label={t.secrets.newForm}
        className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4"
      >
        <div className="flex flex-col gap-3 md:flex-row md:items-start">
          <div className="flex flex-1 flex-col gap-2">
            <Label htmlFor="new-secret-name">{t.secrets.name}</Label>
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
              warning={replaces ? t.secrets.nameTaken : undefined}
              help={nameHelp(t, SECRET_NAME_RULE)}
            />
          </div>
          <div className="flex flex-1 flex-col gap-2">
            <Label htmlFor="new-secret-value">{t.secrets.value}</Label>
            <ValueField
              id="new-secret-value"
              label={t.secrets.value}
              value={value}
              onChange={setValue}
            />
          </div>
          <Button
            type="submit"
            working={resource.working('create')}
            className="md:mt-7"
          >
            {t.secrets.save}
          </Button>
        </div>
        {failed !== undefined && (
          <DismissibleAlert
            label={t.secrets.dismissWriteFailure(failed)}
            onDismiss={() => setFailed(undefined)}
          >
            {t.secrets.writeFailed(failed)}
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
  const t = useTexts();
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
      aria-label={t.secrets.replaceForm(name)}
      className="flex flex-col gap-2"
    >
      <ValueField
        id={`value-${name}`}
        label={t.secrets.newValueOf(name)}
        value={value}
        onChange={setValue}
      />
      {failed && (
        <DismissibleAlert
          label={t.secrets.dismissWriteFailure(name)}
          onDismiss={() => setFailed(false)}
        >
          {t.secrets.writeFailed(name)}
        </DismissibleAlert>
      )}
      <div className="flex gap-2">
        <Button type="submit" size="sm" working={resource.working('replace')}>
          {t.secrets.save}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          {t.common.cancel}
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
  const t = useTexts();
  const { language } = useLanguage();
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
            {t.secrets.states[secret.state]}
          </Badge>
          <div className="ml-auto flex gap-2">
            <Button
              ref={replaceButton}
              variant="outline"
              size="sm"
              aria-label={t.secrets.replaceOf(secret.name)}
              onClick={() => setReplacing(!replacing)}
            >
              {t.secrets.replace}
            </Button>
            <Button
              variant="outline"
              size="sm"
              aria-label={t.secrets.deleteOf(secret.name)}
              onClick={() => onDelete(secret)}
            >
              {t.secrets.delete}
            </Button>
          </div>
        </div>
        <dl className="grid gap-3 text-sm md:grid-cols-3">
          <div className="flex flex-col">
            <dt className="text-xs text-(color:--muted-foreground)">
              {t.secrets.created}
            </dt>
            <dd>{formatDate(secret.created_at, language)}</dd>
          </div>
          <div className="flex flex-col">
            <dt className="text-xs text-(color:--muted-foreground)">
              {t.secrets.updated}
            </dt>
            <dd>{formatDate(secret.updated_at, language)}</dd>
          </div>
          <div className="flex flex-col">
            <dt className="text-xs text-(color:--muted-foreground)">
              {t.secrets.entries}
            </dt>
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
            {t.secrets.sentInHeaders(
              secret.otel_headers.length,
              <HeaderNames headers={secret.otel_headers} />,
            )}
          </p>
        )}
        {secret.state === 'orphan' && (
          <p className="text-sm text-(color:--muted-foreground)">
            {t.secrets.unused}
          </p>
        )}
        {tooShort && (
          <p className="text-sm text-(color:--warning-foreground)">
            {t.problems.secretTooShort.charAt(0).toUpperCase()}
            {t.problems.secretTooShort.slice(1)}.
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

/** The names of the headers a Secret fills, for a sentence of the catalogue. */
function HeaderNames({ headers }: { headers: readonly string[] }) {
  return (
    <span className="mono-inline wrap-anywhere">{headers.join(', ')}</span>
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
  const t = useTexts();
  const remove = useDeleteSecret(client);
  const { name, entries, otel_headers: headers } = secret;
  return (
    <ConfirmDialog
      resourceKey={secretResource(name)}
      title={t.secrets.deleteTitle(name)}
      description={
        entries.length === 0 && headers.length === 0 ? (
          <p>{t.secrets.unreferenced}</p>
        ) : (
          <>
            {entries.length > 0 && (
              <>
                <p>{t.secrets.breaksEntries}</p>
                <ul className="mt-2 list-disc pl-5">
                  {entries.map((entry) => (
                    <li key={entry}>{entry}</li>
                  ))}
                </ul>
              </>
            )}
            {headers.length > 0 && (
              <p className={entries.length > 0 ? 'mt-2' : undefined}>
                {t.secrets.stopsExport(
                  headers.length,
                  <HeaderNames headers={headers} />,
                )}
              </p>
            )}
          </>
        )
      }
      confirmLabel={t.secrets.delete}
      failureText={t.secrets.deleteFailed(name)}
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
  const t = useTexts();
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
        <PageTitle id="secrets-title" title={t.secrets.title} />
        <p className="text-sm text-(color:--muted-foreground)">
          {t.secrets.intro}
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
          {saved === undefined ? '' : t.secrets.saved(saved)}
        </output>
        {load.spinner && (
          <div className="flex justify-center py-8">
            <Spinner className="size-6" />
          </div>
        )}
        {secrets.isError && (
          <Alert variant="destructive" role="alert">
            {vaultClosed ? t.common.vaultClosed : t.secrets.readFailed}
          </Alert>
        )}
        {!load.busy && secrets.data?.length === 0 && (
          <p className="text-sm text-(color:--muted-foreground)">
            {t.secrets.none}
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
