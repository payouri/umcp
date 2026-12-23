import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, createClient } from '@umcp/contracts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Route, Switch } from 'wouter';
import { ActionsProvider, type Clock, DEFAULT_CLOCK } from './action.tsx';
import { AddPage } from './add-page.tsx';
import { ArrivalsProvider, createArrivals } from './arrival.tsx';
import { BackupPage } from './backup-page.tsx';
import { Dashboard } from './dashboard.tsx';
import { LeaveGuardProvider } from './leave-guard.tsx';
import { Login } from './login.tsx';
import { OrphanOffer } from './orphan-offer.tsx';
import { SecretsPage } from './secrets-page.tsx';
import { SettingsPage } from './settings-page.tsx';
import { SkipLink } from './skip-link.tsx';
import { clearToken, readToken, saveToken } from './token-store.ts';
import { TokensPage } from './tokens-page.tsx';

const REFUSED = 'Le Gateway a refusé le Jeton. Collez-en un autre.';

export function App({
  fetch: doFetch,
  clock = DEFAULT_CLOCK,
}: {
  fetch?: typeof fetch;
  clock?: Clock;
}) {
  const [token, setToken] = useState(readToken);
  const [notice, setNotice] = useState<string>();
  const [arrivals] = useState(createArrivals);
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );

  const clientFor = useCallback(
    (value: string) => createClient({ token: value, fetch: doFetch }),
    [doFetch],
  );
  const client = useMemo(
    () => (token === undefined ? undefined : clientFor(token)),
    [token, clientFor],
  );

  const logout = useCallback(
    (reason?: string) => {
      clearToken();
      queryClient.clear();
      arrivals.expect();
      setNotice(reason);
      setToken(undefined);
    },
    [queryClient, arrivals],
  );
  // A refused Jeton, from any query or mutation, sends back to the login page.
  useEffect(() => {
    const refused = (error: unknown) => {
      if (error instanceof ApiError && error.status === 401) logout(REFUSED);
    };
    const queries = queryClient.getQueryCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'error') {
        refused(event.action.error);
      }
    });
    const mutations = queryClient.getMutationCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'error') {
        refused(event.action.error);
      }
    });
    return () => {
      queries();
      mutations();
    };
  }, [queryClient, logout]);

  const login = (
    <Login
      clientFor={clientFor}
      notice={notice}
      onLogin={(value) => {
        saveToken(value);
        arrivals.expect();
        setNotice(undefined);
        setToken(value);
      }}
    />
  );

  const signOut = () => logout();
  const refused = () => logout(REFUSED);

  return (
    <QueryClientProvider client={queryClient}>
      <ActionsProvider clock={clock}>
        <ArrivalsProvider arrivals={arrivals}>
          {client === undefined ? (
            login
          ) : (
            <LeaveGuardProvider>
              <SkipLink />
              <OrphanOffer client={client} />
              <Switch>
                <Route path="/add">
                  <AddPage
                    client={client}
                    onLogout={signOut}
                    onRefused={refused}
                  />
                </Route>
                <Route path="/secrets">
                  <SecretsPage client={client} onLogout={signOut} />
                </Route>
                <Route path="/backup">
                  <BackupPage client={client} onLogout={signOut} />
                </Route>
                <Route path="/settings">
                  <SettingsPage client={client} onLogout={signOut} />
                </Route>
                <Route path="/tokens">
                  <TokensPage client={client} onLogout={signOut} />
                </Route>
                <Route>
                  <Dashboard client={client} onLogout={signOut} />
                </Route>
              </Switch>
            </LeaveGuardProvider>
          )}
        </ArrivalsProvider>
      </ActionsProvider>
    </QueryClientProvider>
  );
}
