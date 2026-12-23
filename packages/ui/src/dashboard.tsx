import type { Client, Problem } from '@umcp/contracts';
import { Plus } from 'lucide-react';
import { Link, Route, Switch } from 'wouter';
import { useInitialLoad } from './action.tsx';
import { Button } from './components/ui/button.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { PageTitle } from './page-title.tsx';
import { ProfilePage } from './profile-page.tsx';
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
            key={name}
            client={client}
            name={name}
            loading={state.isPending}
            loaded={state.data !== undefined}
            server={state.data?.servers[name]}
            problems={problems}
            now={state.dataUpdatedAt}
            markSeen={markSeen}
          />
        )}
      </Route>
      <Route path="/profiles/:name">
        {({ name }) => (
          <ProfilePage
            client={client}
            name={name}
            state={state.data}
            stateLoading={state.isPending}
          />
        )}
      </Route>
      <Route>
        <PageTitle title="Page introuvable" />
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

  const running = servers.filter(([, { state }]) => state === 'running').length;
  const empty = !load.busy && state.data !== undefined && servers.length === 0;

  return (
    <section
      aria-labelledby="servers-title"
      aria-busy={load.busy}
      className="flex flex-col gap-3"
    >
      <div className="flex items-baseline gap-3">
        <PageTitle id="servers-title" title="Serveurs" />
        {servers.length > 0 && (
          <p className="text-xs text-(color:--muted-foreground)">
            {servers.length} {servers.length > 1 ? 'serveurs' : 'serveur'},{' '}
            {running} {running > 1 ? 'actifs' : 'actif'}
          </p>
        )}
        {!empty && (
          <Button
            asChild
            variant="outline"
            size="sm"
            className="ml-auto self-center"
          >
            <Link href="/add">
              <Plus aria-hidden />
              Ajouter
            </Link>
          </Button>
        )}
      </div>
      {load.spinner && (
        <div className="flex justify-center py-8">
          <Spinner className="size-6" />
        </div>
      )}
      {empty && (
        <div className="flex flex-col items-start gap-4 rounded-(--radius-card) border border-dashed bg-(color:--card) px-6 py-8">
          <div className="flex flex-col gap-2">
            <p className="text-2xl leading-tight font-semibold">
              Aucun serveur dans la Config.
            </p>
            <p className="max-w-prose text-sm text-(color:--muted-foreground)">
              Ajoutez un serveur MCP : le Gateway le lance au premier appel
              d’une Session, puis l’arrête quand plus personne ne s’en sert.
            </p>
          </div>
          <Button asChild>
            <Link href="/add">
              <Plus aria-hidden />
              Ajouter un serveur
            </Link>
          </Button>
        </div>
      )}
      {servers.length > 0 && (
        <ul className="flex flex-col rounded-(--radius-card) border bg-(color:--card) text-(color:--card-foreground)">
          {servers.map(([name, server]) => (
            <ServerRow
              key={name}
              name={name}
              server={server}
              problems={problems.filter(
                ({ carrier }) =>
                  carrier.kind === 'entry' && carrier.name === name,
              )}
              now={state.dataUpdatedAt}
              perform={perform}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
