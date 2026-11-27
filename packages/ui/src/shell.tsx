import { queryOptions, useQuery } from '@tanstack/react-query';
import { type Client, whoamiRoute } from '@umcp/contracts';
import { LogOut } from 'lucide-react';
import type { ReactNode } from 'react';
import { Toaster } from 'sonner';
import { useInitialLoad } from './action.tsx';
import { Button } from './components/ui/button.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { GlobalBanner, useBannerState } from './global-banner.tsx';
import { Nav } from './nav.tsx';

export function whoamiQueryOptions(client: Client) {
  return queryOptions({
    queryKey: ['whoami'],
    queryFn: () => client.call(whoamiRoute),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export type ShellState = ReturnType<typeof useBannerState>;

/** The frame of a screen: the title, the screens, the Jeton in use and the logout. */
export function Shell({
  client,
  onLogout,
  children,
}: {
  client: Client;
  onLogout: () => void;
  /** A function gets what the frame reads from the state, for the screens that need it. */
  children: ReactNode | ((shell: ShellState) => ReactNode);
}) {
  const whoami = useQuery(whoamiQueryOptions(client));
  const identity = useInitialLoad(whoami.isPending);
  const { state, seen, unreachable } = useBannerState(client);
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-6">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">umcp</h1>
        <Nav />
        <span
          className="ml-auto text-sm text-(color:--muted-foreground)"
          aria-busy={identity.busy}
        >
          {identity.busy
            ? identity.spinner && <Spinner />
            : whoami.data !== undefined && `Jeton ${whoami.data.name}`}
        </span>
        <Button variant="ghost" size="sm" onClick={onLogout}>
          <LogOut aria-hidden />
          Se déconnecter
        </Button>
      </header>
      <GlobalBanner
        state={state}
        unseen={seen.unseen}
        unreachable={unreachable}
      />
      <Toaster theme="system" />
      {typeof children === 'function'
        ? children({ state, seen, unreachable })
        : children}
    </div>
  );
}
