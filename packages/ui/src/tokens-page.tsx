import { useQuery } from '@tanstack/react-query';
import {
  ApiError,
  type Client,
  SERVER_NAME_PATTERN,
  type TokenCreated,
  type TokenInfo,
} from '@umcp/contracts';
import { type FormEvent, useState } from 'react';
import { ResourceScope, useInitialLoad, useResource } from './action.tsx';
import {
  tokensQueryOptions,
  useCreateToken,
  useRevokeToken,
} from './admin-queries.ts';
import { Alert } from './components/ui/alert.tsx';
import { Badge } from './components/ui/badge.tsx';
import { Button } from './components/ui/button.tsx';
import { FieldError } from './components/ui/field-error.tsx';
import { FieldHelp } from './components/ui/field-help.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { ConfirmDialog } from './confirm-dialog.tsx';
import { CopyButton } from './copy-button.tsx';
import { errorProps } from './field-state.ts';
import { useErrorFocus } from './focus.ts';
import { formatDate } from './format.ts';
import { nameFault } from './name-fault.ts';
import { PageTitle } from './page-title.tsx';
import { tokenCreateResource, tokenResource } from './resource-keys.ts';
import { Shell, whoamiQueryOptions } from './shell.tsx';

const NEVER_USED = 'pas encore utilisé depuis le démarrage';

/**
 * The command that plugs Claude Code into the Gateway. The Jeton stays a
 * `${UMCP_TOKEN}` reference: its value would end up in plain text in
 * `~/.claude.json` (docs/branchement.md, section 2).
 */
const connectCommand = (origin: string) =>
  `claude mcp add --transport http --scope user umcp ${origin}/mcp \\\n  --header 'Authorization: Bearer \${UMCP_TOKEN}'`;

/** The value of a new Jeton and how to plug it in: here once, and gone when it is dismissed. */
function CreatedToken({
  token,
  onDismiss,
}: {
  token: TokenCreated;
  onDismiss: () => void;
}) {
  const command = connectCommand(window.location.origin);
  return (
    <Alert as="output" variant="success" className="flex flex-col gap-4">
      <p className="font-medium">
        Jeton {token.name} créé. Copiez-le maintenant : il ne sera plus affiché.
      </p>
      <ol className="flex flex-col gap-4">
        <li className="flex flex-col gap-2">
          <p>
            <span className="font-medium">1.</span> Mettez cette valeur dans{' '}
            <code>UMCP_TOKEN</code>, dans l'environnement de l'Agent : la clé{' '}
            <code>env</code> de <code>~/.claude/settings.json</code> pour Claude
            Code.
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
          </div>
        </li>
        <li className="flex flex-col gap-2">
          <p>
            <span className="font-medium">2.</span> Lancez cette commande. Elle
            lit le Jeton dans <code>UMCP_TOKEN</code> et ne l'écrit pas dans{' '}
            <code>~/.claude.json</code>.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <code
              data-testid="connect-command"
              className="min-w-0 flex-1 rounded-(--radius) border bg-(color:--background) px-3 py-1.5 mono-inline break-all whitespace-pre-wrap text-(color:--foreground)"
            >
              {command}
            </code>
            <CopyButton
              text={command}
              label="Copier la commande"
              done="Commande copiée."
            />
          </div>
          <p className="text-sm">
            Pour viser un Profil, voir <code>docs/branchement.md</code>.
          </p>
        </li>
      </ol>
      <div>
        <Button size="sm" variant="outline" onClick={onDismiss}>
          J'ai copié le Jeton
        </Button>
      </div>
    </Alert>
  );
}

const TOKEN_NAME_RULE = {
  pattern: SERVER_NAME_PATTERN,
  characters: 'minuscules sans accent, chiffres, tirets',
  maxLength: 32,
};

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
  const resource = useResource(tokenCreateResource);
  const [name, setName] = useState('');
  const [failure, setFailure] = useState<string>();
  const [refusal, setRefusal] = useState<string>();
  const { container, focusError } = useErrorFocus<HTMLFormElement>();
  const fault = name === '' ? undefined : nameFault(name, TOKEN_NAME_RULE);
  const nameError = fault ?? refusal;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name === '' || fault !== undefined) {
      if (name === '') setRefusal('Donnez un nom au Jeton.');
      focusError();
      return;
    }
    void resource.run(() => create.mutateAsync(name), {
      onStart: () => {
        setFailure(undefined);
        setRefusal(undefined);
      },
      onSuccess: (token) => {
        onCreated(token);
        setName('');
      },
      onError: (error) => {
        if (error instanceof ApiError && error.status === 409) {
          setRefusal('Un Jeton porte déjà ce nom.');
          focusError();
        } else {
          setFailure('Impossible de créer le Jeton.');
        }
      },
    });
  };

  return (
    <div className="flex flex-col gap-3">
      <ResourceScope resource={resource}>
        <form
          ref={container}
          onSubmit={submit}
          aria-label="Nouveau Jeton"
          className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4 md:flex-row md:items-start"
        >
          <div className="flex flex-1 flex-col gap-2">
            <Label htmlFor="new-token-name">Nom du Jeton</Label>
            <Input
              id="new-token-name"
              className="mono-inline"
              {...errorProps(
                'new-token-name-error',
                nameError !== undefined,
                'new-token-name-help',
              )}
              autoComplete="off"
              spellCheck={false}
              placeholder="agent-ci"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setRefusal(undefined);
              }}
            />
            <FieldError id="new-token-name-error">{nameError}</FieldError>
            {nameError === undefined && (
              <FieldHelp id="new-token-name-help">
                Minuscules, chiffres et tirets, {TOKEN_NAME_RULE.maxLength}{' '}
                caractères au plus.
              </FieldHelp>
            )}
          </div>
          <Button type="submit" working className="md:mt-7">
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

function TokenRow({
  token,
  own,
  onAskRevoke,
}: {
  token: TokenInfo;
  own: boolean;
  onAskRevoke: (token: TokenInfo) => void;
}) {
  return (
    <li className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4 text-(color:--card-foreground) md:flex-row md:items-center md:gap-6">
      <div className="flex min-w-0 items-center gap-3 md:w-64">
        <h2 className="truncate mono-inline font-medium">{token.name}</h2>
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
          <dd>{lastUsed(token)}</dd>
        </div>
      </dl>
      <Button
        variant="outline"
        size="sm"
        aria-label={`Révoquer ${token.name}`}
        onClick={() => onAskRevoke(token)}
      >
        Révoquer
      </Button>
    </li>
  );
}

const lastUsed = (token: TokenInfo) =>
  token.last_used_at === null ? NEVER_USED : formatDate(token.last_used_at);

/**
 * Revoking a Jeton is final and cuts the Sessions that use it, so every
 * revocation is confirmed. Until the request ends, the dialog cannot be closed.
 */
function RevokeDialog({
  client,
  token,
  own,
  onRevoked,
  onClose,
}: {
  client: Client;
  token: TokenInfo;
  own: boolean;
  onRevoked: (name: string) => void;
  onClose: () => void;
}) {
  const revoke = useRevokeToken(client);
  const { name } = token;

  return (
    <ConfirmDialog
      resourceKey={tokenResource(name)}
      title={`Révoquer le Jeton ${name} ?`}
      description={
        <div className="flex flex-col gap-2">
          <p>Dernière utilisation : {lastUsed(token)}.</p>
          <p>
            Les Sessions qui l'utilisent perdront l'accès. La révocation est
            définitive.
          </p>
          {own && (
            <p>
              C'est le Jeton que cette UI utilise. Une fois révoqué, le Gateway
              la refusera et vous reviendrez à la page de connexion.
            </p>
          )}
        </div>
      }
      confirmLabel="Révoquer"
      failureText={`Impossible de révoquer ${name}.`}
      task={() => revoke.mutateAsync(name)}
      onDone={() => onRevoked(name)}
      onClose={onClose}
    />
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
  const load = useInitialLoad(tokens.isPending);
  const whoami = useQuery(whoamiQueryOptions(client));
  const [revoking, setRevoking] = useState<TokenInfo>();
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
        <PageTitle id="tokens-title" title="Jetons" />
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
              token={token}
              own={token.name === ownName}
              onAskRevoke={setRevoking}
            />
          ))}
        </ul>
      </section>
      {revoking !== undefined && (
        <RevokeDialog
          key={revoking.name}
          client={client}
          token={revoking}
          own={revoking.name === ownName}
          onRevoked={forgetCreated}
          onClose={() => setRevoking(undefined)}
        />
      )}
    </Shell>
  );
}
