import {
  MutationCache,
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { ApiError, createClient } from '@umcp/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Route, Switch } from 'wouter';
import { ActionsProvider, type Clock, DEFAULT_CLOCK } from './action.tsx';
import { AddPage } from './add-page.tsx';
import { BackupPage } from './backup-page.tsx';
import { Dashboard } from './dashboard.tsx';
import { Login } from './login.tsx';
import { OrphanOffer } from './orphan-offer.tsx';
import { SecretsPage } from './secrets-page.tsx';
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
  const onError = useRef<(error: unknown) => void>(() => {});
  const [queryClient] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({
          onError: (error) => onError.current(error),
        }),
        mutationCache: new MutationCache({
          onError: (error) => onError.current(error),
        }),
        defaultOptions: { queries: { retry: false } },
      }),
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
      setNotice(reason);
      setToken(undefined);
    },
    [queryClient],
  );
  useEffect(() => {
    onError.current = (error) => {
      if (error instanceof ApiError && error.status === 401) logout(REFUSED);
    };
  }, [logout]);

  const login = (
    <Login
      clientFor={clientFor}
      notice={notice}
      onLogin={(value) => {
        saveToken(value);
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
        {client === undefined ? (
          login
        ) : (
          <>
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
              <Route path="/tokens">
                <TokensPage client={client} onLogout={signOut} />
              </Route>
              <Route>
                <Dashboard client={client} onLogout={signOut} />
              </Route>
            </Switch>
          </>
        )}
      </ActionsProvider>
    </QueryClientProvider>
  );
}
