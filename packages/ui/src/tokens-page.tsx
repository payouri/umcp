import { useQuery } from '@tanstack/react-query';
import {
  ApiError,
  type Client,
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
import { FieldMessage } from './components/ui/field-help.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { ConfirmDialog } from './confirm-dialog.tsx';
import { CopyButton } from './copy-button.tsx';
import { messageProps } from './field-state.ts';
import { useErrorFocus } from './focus.ts';
import { formatDate } from './format.ts';
import { useLanguage, useTexts } from './i18n/context.tsx';
import { nameFault, nameHelp, SERVER_NAME_RULE } from './name-fault.ts';
import { PageTitle } from './page-title.tsx';
import { tokenCreateResource, tokenResource } from './resource-keys.ts';
import { Shell, whoamiQueryOptions } from './shell.tsx';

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
  const t = useTexts();
  const command = connectCommand(window.location.origin);
  return (
    <Alert as="output" variant="success" className="flex flex-col gap-4">
      <p className="font-medium">{t.tokens.createdNotice(token.name)}</p>
      <ol className="flex flex-col gap-4">
        <li className="flex flex-col gap-2">
          <p>
            <span className="font-medium">1.</span>{' '}
            {t.tokens.setVariable(
              <code>UMCP_TOKEN</code>,
              <code>env</code>,
              <code>~/.claude/settings.json</code>,
            )}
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
              label={t.tokens.copyOf(token.name)}
              done={t.tokens.valueCopied(token.name)}
            />
          </div>
        </li>
        <li className="flex flex-col gap-2">
          <p>
            <span className="font-medium">2.</span>{' '}
            {t.tokens.runCommand(
              <code>UMCP_TOKEN</code>,
              <code>~/.claude.json</code>,
            )}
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
              label={t.tokens.copyCommand}
              done={t.tokens.commandCopied}
            />
          </div>
          <p className="text-sm">
            {t.tokens.profileHelp(<code>docs/branchement.md</code>)}
          </p>
        </li>
      </ol>
      <div>
        <Button size="sm" variant="outline" onClick={onDismiss}>
          {t.tokens.dismiss}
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
  const t = useTexts();
  const create = useCreateToken(client);
  const resource = useResource(tokenCreateResource);
  const [name, setName] = useState('');
  // The cause and not the sentence, which follows the language.
  const [failed, setFailed] = useState(false);
  const [refusal, setRefusal] = useState<'nameMissing' | 'nameTaken'>();
  const { container, focusError } = useErrorFocus<HTMLFormElement>();
  const fault = name === '' ? undefined : nameFault(t, name, SERVER_NAME_RULE);
  const nameError = fault ?? (refusal && t.tokens[refusal]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name === '' || fault !== undefined) {
      if (name === '') setRefusal('nameMissing');
      focusError();
      return;
    }
    void resource.run(() => create.mutateAsync(name), {
      onStart: () => {
        setFailed(false);
        setRefusal(undefined);
      },
      onSuccess: (token) => {
        onCreated(token);
        setName('');
      },
      onError: (error) => {
        if (error instanceof ApiError && error.status === 409) {
          setRefusal('nameTaken');
          focusError();
        } else {
          setFailed(true);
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
          aria-label={t.tokens.newForm}
          className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4 md:flex-row md:items-start"
        >
          <div className="flex flex-1 flex-col gap-2">
            <Label htmlFor="new-token-name">{t.tokens.name}</Label>
            <Input
              id="new-token-name"
              className="mono-inline"
              {...messageProps('new-token-name', nameError)}
              autoComplete="off"
              spellCheck={false}
              placeholder="agent-ci"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setRefusal(undefined);
              }}
            />
            <FieldMessage
              fieldId="new-token-name"
              error={nameError}
              help={nameHelp(t, SERVER_NAME_RULE)}
            />
          </div>
          <Button type="submit" working className="md:mt-7">
            {t.tokens.create}
          </Button>
        </form>
      </ResourceScope>
      {failed && (
        <Alert variant="destructive" role="alert">
          {t.tokens.createFailed}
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
  const t = useTexts();
  const { language } = useLanguage();
  const lastUsed = useLastUsed();
  return (
    <li className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4 text-(color:--card-foreground) md:flex-row md:items-center md:gap-6">
      <div className="flex min-w-0 items-center gap-3 md:w-64">
        <h2 className="truncate mono-inline font-medium">{token.name}</h2>
        {own && <Badge>{t.tokens.inUse}</Badge>}
      </div>
      <dl className="grid flex-1 gap-3 text-sm md:grid-cols-2">
        <div className="flex flex-col">
          <dt className="text-xs text-(color:--muted-foreground)">
            {t.tokens.created}
          </dt>
          <dd>{formatDate(token.created_at, language)}</dd>
        </div>
        <div className="flex flex-col">
          <dt className="text-xs text-(color:--muted-foreground)">
            {t.tokens.lastUsed}
          </dt>
          <dd>{lastUsed(token)}</dd>
        </div>
      </dl>
      <Button
        variant="outline"
        size="sm"
        aria-label={t.tokens.revokeOf(token.name)}
        onClick={() => onAskRevoke(token)}
      >
        {t.tokens.revoke}
      </Button>
    </li>
  );
}

function useLastUsed() {
  const t = useTexts();
  const { language } = useLanguage();
  return (token: TokenInfo) =>
    token.last_used_at === null
      ? t.tokens.neverUsed
      : formatDate(token.last_used_at, language);
}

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
  const t = useTexts();
  const lastUsed = useLastUsed();
  const revoke = useRevokeToken(client);
  const { name } = token;

  return (
    <ConfirmDialog
      resourceKey={tokenResource(name)}
      title={t.tokens.revokeTitle(name)}
      description={
        <div className="flex flex-col gap-2">
          <p>{t.tokens.lastUse(lastUsed(token))}</p>
          <p>{t.tokens.revokeWarning}</p>
          {own && <p>{t.tokens.revokeOwnWarning}</p>}
        </div>
      }
      confirmLabel={t.tokens.revoke}
      failureText={t.tokens.revokeFailed(name)}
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
  const t = useTexts();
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
        <PageTitle id="tokens-title" title={t.tokens.title} />
        <p className="text-sm text-(color:--muted-foreground)">
          {t.tokens.intro}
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
            {t.tokens.readFailed}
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
