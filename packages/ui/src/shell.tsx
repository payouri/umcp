import { queryOptions, useQuery } from '@tanstack/react-query';
import { type Client, whoamiRoute } from '@umcp/contracts';
import { LogOut } from 'lucide-react';
import type { ReactNode } from 'react';
import { Toaster } from 'sonner';
import { useLocation } from 'wouter';
import { useInitialLoad } from './action.tsx';
import { Brand } from './brand.tsx';
import { Button } from './components/ui/button.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { GlobalBanner, NoProblems, useBannerState } from './global-banner.tsx';
import { useTexts } from './i18n/context.tsx';
import { cn } from './lib/utils.ts';
import { Nav } from './nav.tsx';
import { MAIN_ID } from './skip-link.tsx';
import { usePublishedHeight } from './use-published-height.ts';

export function whoamiQueryOptions(client: Client) {
  return queryOptions({
    queryKey: ['whoami'],
    queryFn: () => client.call(whoamiRoute),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export type ShellState = ReturnType<typeof useBannerState>;

/** The frame of a screen: the brand, the screens, the Jeton in use and the logout. */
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
  const t = useTexts();
  const whoami = useQuery(whoamiQueryOptions(client));
  const identity = useInitialLoad(whoami.isPending);
  const { state, seen, unreachable } = useBannerState(client);
  const [location] = useLocation();
  const width = location.startsWith('/profiles/')
    ? 'max-w-[90rem]'
    : 'max-w-5xl';
  return (
    <div className="flex min-h-dvh flex-col">
      <div
        ref={usePublishedHeight('--app-bar-height')}
        className="header-rule z-30 bg-(color:--background) md:sticky md:top-0"
      >
        <header
          className={cn(
            'mx-auto flex flex-wrap items-center gap-x-6 gap-y-2 px-4 pt-3 md:min-h-12 md:flex-nowrap md:pt-0',
            width,
          )}
        >
          <Brand to="/" className="shrink-0" />
          <Nav />
          <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1 py-2 md:order-last">
            <NoProblems state={state} unreachable={unreachable} />
            <span
              className="text-[13px] whitespace-nowrap text-(color:--muted-foreground)"
              aria-busy={identity.busy}
            >
              {identity.busy
                ? identity.spinner && <Spinner />
                : whoami.data !== undefined && (
                    <>
                      {t.nav.token}{' '}
                      <span className="font-mono">{whoami.data.name}</span>
                    </>
                  )}
            </span>
            <Button variant="ghost" size="sm" onClick={onLogout}>
              <LogOut aria-hidden />
              {t.nav.logOut}
            </Button>
          </div>
        </header>
      </div>
      <main
        id={MAIN_ID}
        tabIndex={-1}
        className={cn(
          'mx-auto flex w-full flex-1 flex-col gap-6 px-4 py-6 outline-none',
          width,
        )}
      >
        <GlobalBanner
          state={state}
          unseen={seen.unseen}
          unreachable={unreachable}
        />
        <Toaster theme="system" containerAriaLabel={t.common.notifications} />
        {typeof children === 'function'
          ? children({ state, seen, unreachable })
          : children}
      </main>
    </div>
  );
}
