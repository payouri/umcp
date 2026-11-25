import { createClient, type Health, healthRoute } from '@umcp/contracts';
import { type FormEvent, useState } from 'react';
import { Route, Switch } from 'wouter';

type Probe =
  | { state: 'idle' }
  | { state: 'ok'; health: Health }
  | { state: 'error'; message: string };

/** The witness page: paste a token, call `/health` through the typed client. */
function Witness() {
  const [token, setToken] = useState('');
  const [probe, setProbe] = useState<Probe>({ state: 'idle' });

  const check = (event: FormEvent) => {
    event.preventDefault();
    createClient({ token })
      .call(healthRoute)
      .then(
        (health) => setProbe({ state: 'ok', health }),
        (error: unknown) =>
          setProbe({
            state: 'error',
            message: error instanceof Error ? error.message : String(error),
          }),
      );
  };

  return (
    <main className="mx-auto flex max-w-md flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">umcp</h1>
      <form onSubmit={check} className="flex flex-col gap-2">
        <label htmlFor="token" className="text-sm">
          Jeton
        </label>
        <input
          id="token"
          type="password"
          value={token}
          onChange={(event) => setToken(event.target.value)}
          className="rounded border border-neutral-400 px-2 py-1"
        />
        <button
          type="submit"
          className="rounded bg-neutral-900 px-3 py-1 text-white"
        >
          Vérifier l'état
        </button>
      </form>
      {probe.state === 'ok' && (
        <p role="status">
          Gateway {probe.health.status}, version {probe.health.version}, en
          service depuis {probe.health.uptime_s} s
        </p>
      )}
      {probe.state === 'error' && <p role="alert">{probe.message}</p>}
    </main>
  );
}

export function App() {
  return (
    <Switch>
      <Route path="/" component={Witness} />
      <Route>
        <main className="p-6">Page introuvable</main>
      </Route>
    </Switch>
  );
}
