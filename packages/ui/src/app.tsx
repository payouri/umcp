import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ApiError, createClient } from '@umcp/contracts';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Route, Switch } from 'wouter';
import { ActionsProvider, type Clock, DEFAULT_CLOCK } from './action.tsx';
import { AddPage } from './add-page.tsx';
import { ArrivalsProvider, createArrivals } from './arrival.tsx';
import { BackupPage } from './backup-page.tsx';
import { Dashboard } from './dashboard.tsx';
import { LanguageProvider } from './i18n/context.tsx';
import { LeaveGuardProvider } from './leave-guard.tsx';
import { Login } from './login.tsx';
import { OrphanOffer } from './orphan-offer.tsx';
import { SecretsPage } from './secrets-page.tsx';
import { clearSeen } from './seen-store.ts';
import { SettingsPage } from './settings-page.tsx';
import { SkipLink } from './skip-link.tsx';
import { clearToken, readToken, saveToken } from './token-store.ts';
import { TokensPage } from './tokens-page.tsx';
import { ToolsViewProvider } from './tools-view.tsx';

export function App({
  fetch: doFetch,
  clock = DEFAULT_CLOCK,
}: {
  fetch?: typeof fetch;
  clock?: Clock;
}) {
  const [token, setToken] = useState(readToken);
  const [revoked, setRevoked] = useState(false);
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
    (refusedByGateway: boolean) => {
      clearToken();
      clearSeen();
      queryClient.clear();
      arrivals.expect();
      setRevoked(refusedByGateway);
      setToken(undefined);
    },
    [queryClient, arrivals],
  );
  // A refused Jeton, from any query or mutation, sends back to the login page.
  useEffect(() => {
    const refused = (error: unknown) => {
      if (error instanceof ApiError && error.status === 401) logout(true);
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
      revoked={revoked}
      onLogin={(value) => {
        saveToken(value);
        arrivals.expect();
        setRevoked(false);
        setToken(value);
      }}
    />
  );

  const signOut = () => logout(false);
  const refused = () => logout(true);

  return (
    <LanguageProvider>
      <ToolsViewProvider>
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
      </ToolsViewProvider>
    </LanguageProvider>
  );
}
