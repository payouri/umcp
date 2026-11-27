import type { Client, Problem } from '@umcp/contracts';
import { Plus } from 'lucide-react';
import { Link, Route, Switch } from 'wouter';
import { useInitialLoad } from './action.tsx';
import { Button } from './components/ui/button.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { ProfilesSection } from './profiles-section.tsx';
import { ServerDetail } from './server-detail.tsx';
import { ServerRow } from './server-list.tsx';
import { Shell, type ShellState } from './shell.tsx';
import { useServerAction } from './state-query.ts';
import { UpdatesPanel } from './updates-panel.tsx';

export function Dashboard({
  client,
  onLogout,
}: {
  client: Client;
  onLogout: () => void;
}) {
  return (
    <Shell client={client} onLogout={onLogout}>
      {({ state, seen }) => (
        <DashboardBody client={client} state={state} markSeen={seen.markSeen} />
      )}
    </Shell>
  );
}

function DashboardBody({
  client,
  state,
  markSeen,
}: {
  client: Client;
  state: ShellState['state'];
  markSeen: ShellState['seen']['markSeen'];
}) {
  const problems = state.data?.problems ?? [];
  const load = useInitialLoad(state.isPending);

  return (
    <Switch>
      <Route path="/">
        <ServersSection
          client={client}
          state={state}
          problems={problems}
          load={load}
        />

        {!load.busy && state.data !== undefined && (
          <UpdatesPanel client={client} updates={state.data.updates} />
        )}

        {!load.busy && state.data !== undefined && (
          <ProfilesSection client={client} state={state.data} />
        )}
      </Route>
      <Route path="/servers/:name">
        {({ name }) => (
          <ServerDetail
            client={client}
            name={name}
            loading={state.isPending}
            loaded={state.data !== undefined}
            server={state.data?.servers[name]}
            problems={problems}
            markSeen={markSeen}
          />
        )}
      </Route>
      <Route>
        <p>Page introuvable</p>
      </Route>
    </Switch>
  );
}

function ServersSection({
  client,
  state,
  problems,
  load,
}: {
  client: Client;
  state: ShellState['state'];
  problems: readonly Problem[];
  load: ReturnType<typeof useInitialLoad>;
}) {
  const perform = useServerAction(client);
  const servers = load.busy ? [] : Object.entries(state.data?.servers ?? {});

  return (
    <section
      aria-labelledby="servers-title"
      aria-busy={load.busy}
      className="flex flex-col gap-3"
    >
      <div className="flex items-center gap-3">
        <h2 id="servers-title" className="text-lg font-semibold">
          Serveurs
        </h2>
        <Button asChild variant="outline" size="sm" className="ml-auto">
          <Link href="/add">
            <Plus aria-hidden />
            Ajouter
          </Link>
        </Button>
      </div>
      {load.spinner && (
        <div className="flex justify-center py-8">
          <Spinner className="size-6" />
        </div>
      )}
      {!load.busy && state.data !== undefined && servers.length === 0 && (
        <p className="text-sm text-(color:--muted-foreground)">
          Aucun serveur dans la Config.
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {servers.map(([name, server]) => (
          <ServerRow
            key={name}
            name={name}
            server={server}
            problems={problems.filter(
              ({ carrier }) =>
                carrier.kind === 'entry' && carrier.name === name,
            )}
            perform={perform}
          />
        ))}
      </ul>
    </section>
  );
}
