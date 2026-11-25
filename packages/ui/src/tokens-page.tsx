import { useQuery } from '@tanstack/react-query';
import {
  ApiError,
  type Client,
  DEFAULT_IDLE_TIMEOUT,
  IDLE_NEVER,
  LogLevelSchema,
  SERVER_NAME_PATTERN,
  SettingsSchema,
  type TokenCreated,
  type TokenInfo,
} from '@umcp/contracts';
import { Check, Copy } from 'lucide-react';
import { type FormEvent, useState } from 'react';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from './components/ui/dialog.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { Switch } from './components/ui/switch.tsx';
import { formatDate } from './format.ts';
import { Shell, whoamiQueryOptions } from './shell.tsx';

const NEVER_USED = 'pas encore utilisé depuis le démarrage';

const OPENAPI_PATH = '/api/openapi.json';

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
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
      {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
      {copied ? 'Copié' : 'Copier'}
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
          className="min-w-0 flex-1 rounded-md border bg-(color:--background) px-3 py-1.5 text-sm break-all text-(color:--foreground)"
        >
          {token.value}
        </code>
        <CopyButton
          text={token.value}
          label={`Copier le Jeton ${token.name}`}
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
  const [name, setName] = useState('');
  const validName = SERVER_NAME_PATTERN.test(name);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!validName) return;
    create.mutate(name, {
      onSuccess: (token) => {
        onCreated(token);
        setName('');
      },
    });
  };

  const failure =
    create.error instanceof ApiError && create.error.status === 409
      ? 'Un Jeton porte déjà ce nom.'
      : 'Impossible de créer le Jeton.';

  return (
    <div className="flex flex-col gap-3">
      <form
        onSubmit={submit}
        aria-label="Nouveau Jeton"
        className="flex flex-col gap-3 rounded-xl border bg-(color:--card) p-4 md:flex-row md:items-end"
      >
        <div className="flex flex-1 flex-col gap-2">
          <Label htmlFor="new-token-name">Nom du Jeton</Label>
          <Input
            id="new-token-name"
            autoComplete="off"
            spellCheck={false}
            placeholder="agent-ci"
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <Button type="submit" disabled={!validName || create.isPending}>
          Créer un Jeton
        </Button>
      </form>
      {create.isError && (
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

function TokenRow({
  token,
  own,
  pending,
  onRevoke,
}: {
  token: TokenInfo;
  own: boolean;
  pending: boolean;
  onRevoke: (token: TokenInfo) => void;
}) {
  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-(color:--card) p-4 text-(color:--card-foreground) md:flex-row md:items-center md:gap-6">
      <div className="flex min-w-0 items-center gap-3 md:w-64">
        <h3 className="truncate font-medium">{token.name}</h3>
        {own && <Badge variant="secondary">Utilisé par cette UI</Badge>}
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
        disabled={pending}
        aria-label={`Révoquer ${token.name}`}
        onClick={() => onRevoke(token)}
      >
        Révoquer
      </Button>
    </li>
  );
}

/** The Jeton the UI itself uses: revoking it ends this session, so it is confirmed. */
function RevokeOwnDialog({
  token,
  pending,
  onConfirm,
  onClose,
}: {
  token: TokenInfo | undefined;
  pending: boolean;
  onConfirm: (token: TokenInfo) => void;
  onClose: () => void;
}) {
  return (
    <Dialog
      open={token !== undefined}
      onOpenChange={(open) => !open && onClose()}
    >
      <DialogContent>
        {token !== undefined && (
          <>
            <DialogTitle>Révoquer le Jeton {token.name} ?</DialogTitle>
            <DialogDescription>
              C'est le Jeton que cette UI utilise. Une fois révoqué, le Gateway
              la refusera et vous reviendrez à la page de connexion.
            </DialogDescription>
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>
                Annuler
              </Button>
              <Button
                variant="destructive"
                disabled={pending}
                onClick={() => onConfirm(token)}
              >
                Révoquer quand même
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function OpenapiPanel({ client }: { client: Client }) {
  const openapi = useQuery(openapiQueryOptions(client));
  const set = useSetOpenapi(client);
  const url = `${window.location.origin}${OPENAPI_PATH}`;
  const on = openapi.data === true;

  return (
    <section
      aria-labelledby="openapi-title"
      className="flex flex-col gap-3 rounded-xl border bg-(color:--card) p-4"
    >
      <div className="flex items-center gap-3">
        <Switch
          id="openapi-switch"
          checked={on}
          disabled={openapi.data === undefined || set.isPending}
          aria-labelledby="openapi-title"
          onCheckedChange={(enabled) => set.mutate(enabled)}
        />
        <h2 id="openapi-title" className="font-semibold">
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
            className="min-w-0 flex-1 rounded-md border bg-(color:--background) px-3 py-1.5 text-sm break-all"
          >
            {url}
          </code>
          <CopyButton text={url} label="Copier l'URL du document" />
        </div>
      )}
      {(openapi.isError || set.isError) && (
        <Alert variant="destructive" role="alert">
          {set.isError
            ? 'Impossible de changer le réglage openapi.'
            : 'Impossible de lire l’état du document OpenAPI.'}
        </Alert>
      )}
    </section>
  );
}

const LOG_LEVEL_DEFAULT = 'info';

function GlobalSettingsPanel({ client }: { client: Client }) {
  const settings = useQuery(settingsQueryOptions(client));
  const set = useSetSettings(client);
  const [draft, setDraft] = useState<string>();
  const idle = settings.data?.idleTimeout ?? DEFAULT_IDLE_TIMEOUT;
  const shown = draft ?? idle;
  const parsed = SettingsSchema.shape.idleTimeout.safeParse(shown.trim());
  const invalid = draft !== undefined && !parsed.success;
  const loading = settings.data === undefined;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!parsed.success || parsed.data === undefined) return;
    set.mutate(
      { idleTimeout: parsed.data },
      { onSuccess: () => setDraft(undefined) },
    );
  };

  return (
    <section
      aria-labelledby="global-settings-title"
      className="flex flex-col gap-3 rounded-xl border bg-(color:--card) p-4"
    >
      <h2 id="global-settings-title" className="font-semibold">
        Réglages globaux
      </h2>
      <form className="flex flex-col gap-1.5" onSubmit={submit}>
        <Label htmlFor="idle-timeout">Délai d'inactivité</Label>
        <div className="flex items-center gap-2">
          <Input
            id="idle-timeout"
            value={shown}
            disabled={loading || set.isPending}
            aria-invalid={invalid}
            onChange={(event) => setDraft(event.target.value)}
          />
          <Button
            type="submit"
            disabled={
              loading || set.isPending || draft === undefined || invalid
            }
          >
            Enregistrer
          </Button>
        </div>
        <p className="text-sm text-(color:--muted-foreground)">
          Une durée comme <code>10m</code> ou <code>{IDLE_NEVER}</code> pour
          garder les serveurs lancés. Une entrée qui fixe le sien le garde.
        </p>
        {invalid && (
          <p role="alert" className="text-sm text-(color:--destructive)">
            Ni une durée ni «&nbsp;{IDLE_NEVER}&nbsp;».
          </p>
        )}
      </form>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="log-level">Niveau de journal</Label>
        <select
          id="log-level"
          value={settings.data?.logLevel ?? LOG_LEVEL_DEFAULT}
          disabled={loading || set.isPending}
          onChange={(event) => {
            const level = LogLevelSchema.safeParse(event.target.value);
            if (level.success) set.mutate({ logLevel: level.data });
          }}
          className="h-9 w-full rounded-md border border-(color:--input) bg-transparent px-3 text-sm"
        >
          {LogLevelSchema.options.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
      </div>
      {(settings.isError || set.isError) && (
        <Alert variant="destructive" role="alert">
          {set.isError
            ? 'Impossible de changer les réglages.'
            : 'Impossible de lire les réglages.'}
        </Alert>
      )}
    </section>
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
  const whoami = useQuery(whoamiQueryOptions(client));
  const revoke = useRevokeToken(client);
  const [revokingOwn, setRevokingOwn] = useState<TokenInfo>();
  const [created, setCreated] = useState<TokenCreated>();
  const ownName = whoami.data?.name;

  // The created box holds the value of one Jeton: it goes with that Jeton.
  const revokeNamed = (name: string) =>
    revoke.mutate(name, {
      onSuccess: () =>
        setCreated((current) => (current?.name === name ? undefined : current)),
    });

  const ask = (token: TokenInfo) => {
    if (token.name === ownName) setRevokingOwn(token);
    else revokeNamed(token.name);
  };

  return (
    <Shell client={client} onLogout={onLogout}>
      <section aria-labelledby="tokens-title" className="flex flex-col gap-3">
        <h2 id="tokens-title" className="text-lg font-semibold">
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
        {tokens.isPending && (
          <p className="text-sm text-(color:--muted-foreground)">Chargement…</p>
        )}
        {tokens.isError && (
          <Alert variant="destructive" role="alert">
            Impossible de lire les Jetons.
          </Alert>
        )}
        {revoke.isError && revoke.variables !== undefined && (
          <Alert variant="destructive" role="alert">
            Impossible de révoquer {revoke.variables}.
          </Alert>
        )}
        <ul className="flex flex-col gap-3">
          {tokens.data?.map((token) => (
            <TokenRow
              key={token.name}
              token={token}
              own={token.name === ownName}
              pending={revoke.isPending && revoke.variables === token.name}
              onRevoke={ask}
            />
          ))}
        </ul>
      </section>
      <OpenapiPanel client={client} />
      <GlobalSettingsPanel client={client} />
      <RevokeOwnDialog
        token={revokingOwn}
        pending={revoke.isPending}
        onConfirm={(token) => revokeNamed(token.name)}
        onClose={() => setRevokingOwn(undefined)}
      />
    </Shell>
  );
}
