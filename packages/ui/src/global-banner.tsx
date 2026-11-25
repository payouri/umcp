import { useQuery } from '@tanstack/react-query';
import type { Client, Problem } from '@umcp/contracts';
import { useLocation } from 'wouter';
import { ProblemsBanner } from './problems-banner.tsx';
import { serverRowId } from './server-list.tsx';
import { stateQueryOptions } from './state-query.ts';
import { type SeenErrors, useSeenErrors } from './use-seen-errors.ts';

/** The state the global banner reads, and the « seen » cursors it shares with the page. */
export function useBannerState(client: Client) {
  const state = useQuery(stateQueryOptions(client));
  return { state, seen: useSeenErrors(state.data) };
}

/** Waits for the target screen to render before it scrolls to the place. */
function reveal(id: string, fallback?: string) {
  setTimeout(() => {
    const target =
      document.getElementById(id) ??
      (fallback === undefined ? null : document.getElementById(fallback));
    target?.scrollIntoView?.({ block: 'center' });
    target?.focus();
  }, 0);
}

/** The Problems banner of every authenticated screen (spec section 11.1). */
export function GlobalBanner({
  state,
  unseen,
}: {
  state: ReturnType<typeof useBannerState>['state'];
  unseen: SeenErrors['unseen'];
}) {
  const [, navigate] = useLocation();
  if (state.data === undefined) return null;
  const data = state.data;

  const canOpen = ({ carrier }: Problem) =>
    carrier.kind === 'secret' ||
    (carrier.name !== undefined &&
      (carrier.kind === 'profile' ||
        (carrier.kind === 'entry' &&
          data.servers[carrier.name] !== undefined)));

  const open = ({ carrier }: Problem) => {
    const { name } = carrier;
    if (carrier.kind === 'secret') {
      navigate('/secrets');
      return;
    }
    if (name === undefined) return;
    if (carrier.kind === 'profile') {
      navigate('/');
      reveal(`profile-${name}`, 'profiles-title');
      return;
    }
    const row = document.getElementById(serverRowId(name));
    if (row === null) {
      navigate(`/servers/${encodeURIComponent(name)}`);
      return;
    }
    row.scrollIntoView?.({ block: 'center' });
    row.focus();
  };

  return (
    <ProblemsBanner
      problems={data.problems}
      unseen={unseen}
      canOpen={canOpen}
      onOpen={open}
    />
  );
}
