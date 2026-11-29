import { useQuery } from '@tanstack/react-query';
import {
  ApiError,
  type Client,
  DEFAULT_IDLE_TIMEOUT,
  IDLE_NEVER,
  LogLevelSchema,
  SERVER_NAME_PATTERN,
  type Settings,
  SettingsSchema,
  type TokenCreated,
  type TokenInfo,
} from '@umcp/contracts';
import { Copy } from 'lucide-react';
import { type ChangeEvent, type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { ResourceScope, useInitialLoad, useResource } from './action.tsx';
import {
  openapiQueryOptions,
  settingsQueryOptions,
  tokensQueryOptions,
  useCreateToken,
  useRevokeToken,
  useSetOpenapi,
  useSetSettings,
} from './admin-queries.ts';
import { Alert } from './components/ui/alert.tsx';
import { Badge } from './components/ui/badge.tsx';
import { Button } from './components/ui/button.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { Select } from './components/ui/select.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { Switch } from './components/ui/switch.tsx';
import { ConfirmDialog } from './confirm-dialog.tsx';
import { errorProps } from './field-state.ts';
import { formatDate } from './format.ts';
import { tokenResource } from './resource-keys.ts';
import { Shell, whoamiQueryOptions } from './shell.tsx';

const NEVER_USED = 'pas encore utilisé depuis le démarrage';

const OPENAPI_PATH = '/api/openapi.json';

function CopyButton({
  text,
  label,
  done,
}: {
  text: string;
  label: string;
  done: string;
}) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(done);
    } catch {
      toast.error('Impossible de copier.');
    }
  };
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={label}
      onClick={() => void copy()}
    >
      <Copy aria-hidden />
      Copier
    </Button>
  );
}

/** The value of a new Jeton: here once, and gone when it is dismissed. */
function CreatedToken({
  token,
  onDismiss,
}: {
  token: TokenCreated;
  onDismiss: () => void;
}) {
  return (
    <Alert variant="success" role="status" className="flex flex-col gap-2">
      <p className="font-medium">
        Jeton {token.name} créé. Copiez-le maintenant : il ne sera plus affiché.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <code
          data-testid="created-token"
          className="min-w-0 flex-1 rounded-(--radius) border bg-(color:--background) px-3 py-1.5 mono-inline break-all text-(color:--foreground)"
        >
          {token.value}
        </code>
        <CopyButton
          text={token.value}
          label={`Copier le Jeton ${token.name}`}
          done={`Valeur du Jeton ${token.name} copiée.`}
        />
        <Button size="sm" variant="outline" onClick={onDismiss}>
          J'ai copié le Jeton
        </Button>
      </div>
    </Alert>
  );
}

function NewTokenForm({
  client,
  created,
  onCreated,
  onDismiss,
}: {
  client: Client;
  created: TokenCreated | undefined;
  onCreated: (token: TokenCreated) => void;
  onDismiss: () => void;
}) {
  const create = useCreateToken(client);
  const resource = useResource('tokens:new');
  const [name, setName] = useState('');
  const [failure, setFailure] = useState<string>();
  const validName = SERVER_NAME_PATTERN.test(name);
  // An empty field is not an error yet: the button stays off until a name is typed.
  const nameInvalid = name !== '' && !validName;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!validName || resource.blocked) return;
    setFailure(undefined);
    void resource.run(() => create.mutateAsync(name), {
      onSuccess: (token) => {
        onCreated(token);
        setName('');
      },
      onError: (error) =>
        setFailure(
          error instanceof ApiError && error.status === 409
            ? 'Un Jeton porte déjà ce nom.'
            : 'Impossible de créer le Jeton.',
        ),
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <ResourceScope resource={resource}>
        <form
          onSubmit={submit}
          aria-label="Nouveau Jeton"
          className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4 md:flex-row md:items-end"
        >
          <div className="flex flex-1 flex-col gap-2">
            <Label htmlFor="new-token-name">Nom du Jeton</Label>
            <Input
              id="new-token-name"
              className="mono-inline"
              {...errorProps('new-token-name-error', nameInvalid)}
              autoComplete="off"
              spellCheck={false}
              placeholder="agent-ci"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            {nameInvalid && (
              <p
                id="new-token-name-error"
                role="alert"
                className="text-sm text-(color:--destructive)"
              >
                Minuscules, chiffres et tirets, en commençant par une lettre ou
                un chiffre, 32 caractères au plus.
              </p>
            )}
          </div>
          <Button type="submit" disabled={!validName} working>
            Créer un Jeton
          </Button>
        </form>
      </ResourceScope>
      {failure !== undefined && (
        <Alert variant="destructive" role="alert">
          {failure}
        </Alert>
      )}
      {created !== undefined && (
        <CreatedToken token={created} onDismiss={onDismiss} />
      )}
    </div>
  );
}

/**
 * One Jeton is one resource: its revocation blocks this row alone. The Jeton
 * the UI uses is revoked through the confirmation dialog instead.
 */
function TokenRow({
  client,
  token,
  own,
  onAskOwn,
  onRevoked,
}: {
  client: Client;
  token: TokenInfo;
  own: boolean;
  onAskOwn: (token: TokenInfo) => void;
  onRevoked: (name: string) => void;
}) {
  const revoke = useRevokeToken(client);
  const resource = useResource(tokenResource(token.name));
  const [failed, setFailed] = useState(false);

  const revokeNow = () => {
    setFailed(false);
    void resource.run(() => revoke.mutateAsync(token.name), {
      label: 'revoke',
      onSuccess: () => onRevoked(token.name),
      onError: () => setFailed(true),
    });
  };

  return (
    <ResourceScope resource={resource}>
      <li className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4 text-(color:--card-foreground) md:flex-row md:items-center md:gap-6">
        <div className="flex min-w-0 items-center gap-3 md:w-64">
          <h3 className="truncate mono-inline font-medium">{token.name}</h3>
          {own && <Badge>Utilisé par cette UI</Badge>}
        </div>
        <dl className="grid flex-1 gap-3 text-sm md:grid-cols-2">
          <div className="flex flex-col">
            <dt className="text-xs text-(color:--muted-foreground)">Créé</dt>
            <dd>{formatDate(token.created_at)}</dd>
          </div>
          <div className="flex flex-col">
            <dt className="text-xs text-(color:--muted-foreground)">
              Dernière utilisation
            </dt>
            <dd>
              {token.last_used_at === null
                ? NEVER_USED
                : formatDate(token.last_used_at)}
            </dd>
          </div>
        </dl>
        <Button
          variant="outline"
          size="sm"
          working={resource.working('revoke')}
          aria-label={`Révoquer ${token.name}`}
          onClick={() => (own ? onAskOwn(token) : revokeNow())}
        >
          Révoquer
        </Button>
        {failed && (
          <Alert variant="destructive" role="alert" className="md:basis-full">
            Impossible de révoquer {token.name}.
          </Alert>
        )}
      </li>
    </ResourceScope>
  );
}

/**
 * The Jeton the UI itself uses: revoking it ends this session, so it is
 * confirmed. Until the request ends, the dialog cannot be closed.
 */
function RevokeOwnDialog({
  client,
  token,
  onRevoked,
  onClose,
}: {
  client: Client;
  token: TokenInfo;
  onRevoked: (name: string) => void;
  onClose: () => void;
}) {
  const revoke = useRevokeToken(client);
  const { name } = token;

  return (
    <ConfirmDialog
      open
      resourceKey={tokenResource(name)}
      title={`Révoquer le Jeton ${name} ?`}
      description="C'est le Jeton que cette UI utilise. Une fois révoqué, le Gateway la refusera et vous reviendrez à la page de connexion."
      confirmLabel="Révoquer quand même"
      failureText={`Impossible de révoquer ${name}.`}
      task={() => revoke.mutateAsync(name)}
      onDone={() => onRevoked(name)}
      onClose={onClose}
    />
  );
}

const LOG_LEVEL_DEFAULT = 'info';

/**
 * The three global settings are one resource: they write through the same
 * route, so an action on one blocks the other two.
 */
const SETTINGS_RESOURCE = 'settings';

function OpenapiPanel({ client, on }: { client: Client; on: boolean }) {
  const set = useSetOpenapi(client);
  const resource = useResource(SETTINGS_RESOURCE);
  const [failed, setFailed] = useState(false);
  const url = `${window.location.origin}${OPENAPI_PATH}`;

  const toggle = (enabled: boolean) => {
    setFailed(false);
    void resource.run(() => set.mutateAsync(enabled), {
      label: 'openapi',
      onError: () => setFailed(true),
    });
  };

  return (
    <ResourceScope resource={resource}>
      <section
        aria-labelledby="openapi-title"
        className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4"
      >
        <div className="flex items-center gap-3">
          <Switch
            id="openapi-switch"
            working={resource.working('openapi')}
            checked={on}
            aria-labelledby="openapi-title"
            onCheckedChange={toggle}
          />
          <h2 id="openapi-title" className="text-base font-semibold">
            Document OpenAPI
          </h2>
        </div>
        <p className="text-sm text-(color:--muted-foreground)">
          Le Gateway sert le document de son API d'admin quand le réglage{' '}
          <code>openapi</code> est actif. Il se lit avec un Jeton.
        </p>
        {on && (
          <div className="flex flex-wrap items-center gap-2">
            <code
              data-testid="openapi-url"
              className="min-w-0 flex-1 rounded-(--radius) border bg-(color:--background) px-3 py-1.5 mono-inline break-all"
            >
              {url}
            </code>
            <CopyButton
              text={url}
              label="Copier l'URL du document"
              done="URL du document OpenAPI copiée."
            />
          </div>
        )}
        {failed && (
          <Alert variant="destructive" role="alert">
            Impossible de changer le réglage openapi.
          </Alert>
        )}
      </section>
    </ResourceScope>
  );
}

function GlobalSettingsForm({
  client,
  settings,
}: {
  client: Client;
  settings: Settings;
}) {
  const set = useSetSettings(client);
  const resource = useResource(SETTINGS_RESOURCE);
  const [draft, setDraft] = useState<string>();
  const [failed, setFailed] = useState(false);
  const idle = settings.idleTimeout ?? DEFAULT_IDLE_TIMEOUT;
  const shown = draft ?? idle;
  const parsed = SettingsSchema.shape.idleTimeout.safeParse(shown.trim());
  const invalid = draft !== undefined && !parsed.success;

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!parsed.success || parsed.data === undefined || resource.blocked) {
      return;
    }
    setFailed(false);
    const idleTimeout = parsed.data;
    void resource.run(() => set.mutateAsync({ idleTimeout }), {
      label: 'idle-timeout',
      onSuccess: () => {
        setDraft(undefined);
        toast.success("Délai d'inactivité enregistré.");
      },
      onError: () => setFailed(true),
    });
  };

  const changeLevel = (event: ChangeEvent<HTMLSelectElement>) => {
    const level = LogLevelSchema.safeParse(event.target.value);
    if (!level.success || resource.blocked) return;
    setFailed(false);
    void resource.run(() => set.mutateAsync({ logLevel: level.data }), {
      label: 'log-level',
      onSuccess: () => toast.success('Niveau de journal enregistré.'),
      onError: () => setFailed(true),
    });
  };

  return (
    <ResourceScope resource={resource}>
      <section
        aria-labelledby="global-settings-title"
        className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4"
      >
        <h2 id="global-settings-title" className="text-base font-semibold">
          Réglages globaux
        </h2>
        <form className="flex flex-col gap-1.5" onSubmit={save}>
          <Label htmlFor="idle-timeout">Délai d'inactivité</Label>
          <div className="flex items-center gap-2">
            <Input
              id="idle-timeout"
              className="mono-inline"
              value={shown}
              aria-invalid={invalid}
              aria-describedby={
                invalid ? 'idle-timeout-error' : 'idle-timeout-help'
              }
              onChange={(event) => setDraft(event.target.value)}
            />
            <Button
              type="submit"
              working={resource.working('idle-timeout')}
              disabled={draft === undefined || invalid}
            >
              Enregistrer
            </Button>
          </div>
          <p
            id="idle-timeout-help"
            className="text-sm text-(color:--muted-foreground)"
          >
            Une durée comme <code>10m</code> ou <code>{IDLE_NEVER}</code> pour
            garder les serveurs lancés. Une entrée qui fixe le sien le garde.
          </p>
          {invalid && (
            <p
              id="idle-timeout-error"
              role="alert"
              className="text-sm text-(color:--destructive)"
            >
              Ni une durée ni «&nbsp;{IDLE_NEVER}&nbsp;».
            </p>
          )}
        </form>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="log-level">Niveau de journal</Label>
          <Select
            id="log-level"
            working={resource.working('log-level')}
            value={settings.logLevel ?? LOG_LEVEL_DEFAULT}
            onChange={changeLevel}
          >
            {LogLevelSchema.options.map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </Select>
        </div>
        {failed && (
          <Alert variant="destructive" role="alert">
            Impossible de changer les réglages.
          </Alert>
        )}
      </section>
    </ResourceScope>
  );
}

/**
 * The global settings. Until the page has loaded, no value shows: a default is
 * never read as loaded. The page's spinner stands for them meanwhile.
 */
function GlobalSettings({ client, busy }: { client: Client; busy: boolean }) {
  const openapi = useQuery(openapiQueryOptions(client));
  const settings = useQuery(settingsQueryOptions(client));

  return (
    <div aria-busy={busy} className="flex flex-col gap-3">
      {!busy && openapi.isError && (
        <Alert variant="destructive" role="alert">
          Impossible de lire l’état du document OpenAPI.
        </Alert>
      )}
      {!busy && settings.isError && (
        <Alert variant="destructive" role="alert">
          Impossible de lire les réglages.
        </Alert>
      )}
      {!busy && openapi.data !== undefined && (
        <OpenapiPanel client={client} on={openapi.data} />
      )}
      {!busy && settings.data !== undefined && (
        <GlobalSettingsForm client={client} settings={settings.data} />
      )}
    </div>
  );
}

export function TokensPage({
  client,
  onLogout,
}: {
  client: Client;
  onLogout: () => void;
}) {
  const tokens = useQuery(tokensQueryOptions(client));
  const openapi = useQuery(openapiQueryOptions(client));
  const settings = useQuery(settingsQueryOptions(client));
  // One spinner for the page: the list and the settings show together.
  const load = useInitialLoad(
    tokens.isPending || openapi.isPending || settings.isPending,
  );
  const whoami = useQuery(whoamiQueryOptions(client));
  const [revokingOwn, setRevokingOwn] = useState<TokenInfo>();
  const [created, setCreated] = useState<TokenCreated>();
  const ownName = whoami.data?.name;

  // The created box holds the value of one Jeton: it goes with that Jeton.
  const forgetCreated = (name: string) =>
    setCreated((current) => (current?.name === name ? undefined : current));

  return (
    <Shell client={client} onLogout={onLogout}>
      <section
        aria-labelledby="tokens-title"
        aria-busy={load.busy}
        className="flex flex-col gap-3"
      >
        <h2 id="tokens-title" className="text-xl font-semibold">
          Jetons
        </h2>
        <p className="text-sm text-(color:--muted-foreground)">
          Un Jeton par Agent. Sa valeur s'affiche une seule fois, à sa création.
        </p>
        <NewTokenForm
          client={client}
          created={created}
          onCreated={setCreated}
          onDismiss={() => setCreated(undefined)}
        />
        {load.spinner && (
          <div className="flex justify-center py-8">
            <Spinner className="size-6" />
          </div>
        )}
        {tokens.isError && (
          <Alert variant="destructive" role="alert">
            Impossible de lire les Jetons.
          </Alert>
        )}
        <ul className="flex flex-col gap-3">
          {(load.busy ? undefined : tokens.data)?.map((token) => (
            <TokenRow
              key={token.name}
              client={client}
              token={token}
              own={token.name === ownName}
              onAskOwn={setRevokingOwn}
              onRevoked={forgetCreated}
            />
          ))}
        </ul>
      </section>
      <GlobalSettings client={client} busy={load.busy} />
      {revokingOwn !== undefined && (
        <RevokeOwnDialog
          key={revokingOwn.name}
          client={client}
          token={revokingOwn}
          onRevoked={forgetCreated}
          onClose={() => setRevokingOwn(undefined)}
        />
      )}
    </Shell>
  );
}
