import { ApiError, type Client, whoamiRoute } from '@umcp/contracts';
import { type FormEvent, useRef, useState } from 'react';
import { ResourceScope, useResource } from './action.tsx';
import { Brand } from './brand.tsx';
import { Alert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
} from './components/ui/card.tsx';
import { FieldError } from './components/ui/field-error.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { errorProps } from './field-state.ts';
import { useErrorFocus } from './focus.ts';
import { PageTitle } from './page-title.tsx';
import { loginResource } from './resource-keys.ts';

/** Where a Jeton comes from, for who has not read the docs. */
function TokenSources() {
  return (
    <div className="flex flex-col gap-2 text-sm text-(color:--muted-foreground)">
      <p className="font-medium text-(color:--foreground)">
        Où trouver un Jeton ?
      </p>
      <p>
        Après <code className="mono-inline">umcp install</code> : la valeur de{' '}
        <code className="mono-inline">UMCP_TOKEN</code>, rangée par défaut dans
        la clé <code className="mono-inline">env</code> de{' '}
        <code className="mono-inline break-all">~/.claude/settings.json</code>.
      </p>
      <p>
        Dans un conteneur :{' '}
        <code className="mono-inline">
          docker compose run <span className="whitespace-nowrap">--rm</span>{' '}
          umcp token navigateur
        </code>{' '}
        en crée un et l'affiche une fois. Si le Gateway tourne déjà, lancez
        ensuite <code className="mono-inline">docker compose restart</code>.
      </p>
    </div>
  );
}

export function Login({
  clientFor,
  onLogin,
  notice,
}: {
  clientFor: (token: string) => Client;
  onLogin: (token: string) => void;
  notice?: string;
}) {
  const [token, setToken] = useState('');
  const [refusal, setRefusal] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const field = useRef<HTMLInputElement>(null);
  const { container, focusError } = useErrorFocus<HTMLFormElement>();
  const connecting = useResource(loginResource);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = token.trim();
    if (value === '') {
      setRefusal('Collez un Jeton.');
      focusError();
      return;
    }
    void connecting.run(() => clientFor(value).call(whoamiRoute), {
      onStart: () => {
        setRefusal(undefined);
        setFailure(undefined);
      },
      onSuccess: () => onLogin(value),
      onError: (error) => {
        if (error instanceof ApiError && error.status === 401) {
          setRefusal('Jeton refusé par le Gateway.');
          focusError();
        } else {
          setFailure('Le Gateway ne répond pas.');
        }
      },
    });
  };

  const message = failure ?? (refusal === undefined ? notice : undefined);
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <Brand />
      <Card>
        <CardHeader>
          <PageTitle title="Connexion" field={field} className="text-2xl" />
          <CardDescription>
            Collez un Jeton du Gateway pour administrer les serveurs.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ResourceScope resource={connecting}>
            <form
              ref={container}
              onSubmit={submit}
              className="flex flex-col gap-4"
            >
              <div className="flex flex-col gap-2">
                <Label htmlFor="token">Jeton</Label>
                <Input
                  ref={field}
                  id="token"
                  {...errorProps('token-error', refusal !== undefined)}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={token}
                  onChange={(event) => {
                    setToken(event.target.value);
                    setRefusal(undefined);
                  }}
                />
                <FieldError id="token-error">{refusal}</FieldError>
                <TokenSources />
              </div>
              {message !== undefined && (
                <Alert variant="destructive" role="alert">
                  {message}
                </Alert>
              )}
              <Button type="submit" working>
                Se connecter
              </Button>
            </form>
          </ResourceScope>
        </CardContent>
      </Card>
    </main>
  );
}
