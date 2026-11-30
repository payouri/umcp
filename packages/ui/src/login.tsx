import { ApiError, type Client, whoamiRoute } from '@umcp/contracts';
import { type FormEvent, useState } from 'react';
import { ResourceScope, useResource } from './action.tsx';
import { Brand } from './brand.tsx';
import { Alert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from './components/ui/card.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { loginResource } from './resource-keys.ts';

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
  const [error, setError] = useState<string>();
  const connecting = useResource(loginResource);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = token.trim();
    if (value === '' || connecting.blocked) return;
    setError(undefined);
    void connecting.run(() => clientFor(value).call(whoamiRoute), {
      onSuccess: () => onLogin(value),
      onError: (failure) =>
        setError(
          failure instanceof ApiError && failure.status === 401
            ? 'Jeton refusé par le Gateway.'
            : 'Le Gateway ne répond pas.',
        ),
    });
  };

  const message = error ?? notice;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-6 p-6">
      <Brand />
      <Card>
        <CardHeader>
          <CardTitle className="text-2xl">Connexion</CardTitle>
          <CardDescription>
            Collez un Jeton du Gateway pour administrer les serveurs.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ResourceScope resource={connecting}>
            <form onSubmit={submit} className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor="token">Jeton</Label>
                <Input
                  id="token"
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  value={token}
                  onChange={(event) => setToken(event.target.value)}
                />
              </div>
              {message !== undefined && (
                <Alert variant="destructive" role="alert">
                  {message}
                </Alert>
              )}
              <Button type="submit" working disabled={token.trim() === ''}>
                Se connecter
              </Button>
            </form>
          </ResourceScope>
        </CardContent>
      </Card>
    </main>
  );
}
