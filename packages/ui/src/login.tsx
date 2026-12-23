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
import { useTexts } from './i18n/context.tsx';
import { LanguageSwitch } from './language-switch.tsx';
import { PageTitle } from './page-title.tsx';
import { loginResource } from './resource-keys.ts';

/** Where a Jeton comes from, for who has not read the docs. */
function TokenSources() {
  const t = useTexts();
  return (
    <div className="flex flex-col gap-2 text-sm text-(color:--muted-foreground)">
      <p className="font-medium text-(color:--foreground)">
        {t.login.sourcesTitle}
      </p>
      <p>
        {t.login.afterInstall(
          <code className="mono-inline">umcp install</code>,
          <code className="mono-inline">UMCP_TOKEN</code>,
          <code className="mono-inline">env</code>,
          <code className="mono-inline break-all">
            ~/.claude/settings.json
          </code>,
        )}
      </p>
      <p>
        {t.login.inContainer(
          <code className="mono-inline">
            docker compose run <span className="whitespace-nowrap">--rm</span>{' '}
            umcp token navigateur
          </code>,
          <code className="mono-inline">docker compose restart</code>,
        )}
      </p>
    </div>
  );
}

export function Login({
  clientFor,
  onLogin,
  revoked = false,
}: {
  clientFor: (token: string) => Client;
  onLogin: (token: string) => void;
  /** The Gateway refused the Jeton that was in use. */
  revoked?: boolean;
}) {
  const t = useTexts();
  const [token, setToken] = useState('');
  // The causes, not their texts: a message on screen follows the language.
  const [refusal, setRefusal] = useState<'empty' | 'rejected'>();
  const [unreachable, setUnreachable] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const { container, focusError } = useErrorFocus<HTMLFormElement>();
  const connecting = useResource(loginResource);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = token.trim();
    if (value === '') {
      setRefusal('empty');
      focusError();
      return;
    }
    void connecting.run(() => clientFor(value).call(whoamiRoute), {
      onStart: () => {
        setRefusal(undefined);
        setUnreachable(false);
      },
      onSuccess: () => onLogin(value),
      onError: (error) => {
        if (error instanceof ApiError && error.status === 401) {
          setRefusal('rejected');
          focusError();
        } else {
          setUnreachable(true);
        }
      },
    });
  };

  let message: string | undefined;
  if (unreachable) message = t.login.unreachable;
  else if (refusal === undefined && revoked) message = t.login.revoked;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <Brand />
      <Card>
        <CardHeader>
          <PageTitle title={t.login.title} field={field} className="text-2xl" />
          <CardDescription>{t.login.intro}</CardDescription>
        </CardHeader>
        <CardContent>
          <ResourceScope resource={connecting}>
            <form
              ref={container}
              onSubmit={submit}
              className="flex flex-col gap-4"
            >
              <div className="flex flex-col gap-2">
                <Label htmlFor="token">{t.login.token}</Label>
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
                <FieldError id="token-error">
                  {refusal === undefined ? undefined : t.login[refusal]}
                </FieldError>
                <TokenSources />
              </div>
              {message !== undefined && (
                <Alert variant="destructive" role="alert">
                  {message}
                </Alert>
              )}
              <Button type="submit" working>
                {t.login.submit}
              </Button>
            </form>
          </ResourceScope>
        </CardContent>
      </Card>
      <LanguageSwitch />
    </main>
  );
}
