import { ApiError, type Client, whoamiRoute } from '@umcp/contracts';
import { type FormEvent, useState } from 'react';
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
  const [checking, setChecking] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = token.trim();
    if (value === '') return;
    setChecking(true);
    setError(undefined);
    try {
      await clientFor(value).call(whoamiRoute);
      onLogin(value);
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status === 401
          ? 'Jeton refusé par le Gateway.'
          : 'Le Gateway ne répond pas.',
      );
      setChecking(false);
    }
  };

  const message = error ?? notice;
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center gap-4 p-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-xl">umcp</CardTitle>
          <CardDescription>
            Collez un Jeton du Gateway pour administrer les serveurs.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={(event) => void submit(event)}
            className="flex flex-col gap-4"
          >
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
            <Button type="submit" disabled={checking || token.trim() === ''}>
              {checking ? 'Vérification…' : 'Se connecter'}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
