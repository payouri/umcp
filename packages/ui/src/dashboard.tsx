import type { Client } from '@umcp/contracts';
import { Plus } from 'lucide-react';
import { Link, Route, Switch } from 'wouter';
import { Alert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import { ProfilesSection } from './profiles-section.tsx';
import { ServerDetail } from './server-detail.tsx';
import { ServerRow } from './server-list.tsx';
import { Shell, type ShellState } from './shell.tsx';
import {
  type ServerAction,
  useAcceptVersion,
  useCheckVersions,
  useServerAction,
} from './state-query.ts';
import { UpdatesPanel } from './updates-panel.tsx';

const ACTION_VERBS: Record<ServerAction['kind'], string> = {
  restart: 'relancer',
  stop: 'arrêter',
  enable: 'activer',
  disable: 'désactiver',
};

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
  const action = useServerAction(client);
  const check = useCheckVersions(client);
  const accept = useAcceptVersion(client);

  const problems = state.data?.problems ?? [];
  const servers = Object.entries(state.data?.servers ?? {});

  return (
    <>
      {state.isError && (
        <Alert variant="destructive" role="alert">
          Le Gateway ne répond pas. Nouvel essai dans quelques secondes.
        </Alert>
      )}
      {action.isError && action.variables !== undefined && (
        <Alert variant="destructive" role="alert">
          Impossible de {ACTION_VERBS[action.variables.kind]}{' '}
          {action.variables.name}.
        </Alert>
      )}

      {check.isError && (
        <Alert variant="destructive" role="alert">
          Impossible de vérifier les mises à jour.
        </Alert>
      )}
      {accept.isError && accept.variables !== undefined && (
        <Alert variant="destructive" role="alert">
          Impossible de mettre à jour {accept.variables.package}.
        </Alert>
      )}

      <Switch>
        <Route path="/">
          <section
            aria-labelledby="servers-title"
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
            {state.isPending && (
              <p className="text-sm text-(color:--muted-foreground)">
                Chargement…
              </p>
            )}
            {state.data !== undefined && servers.length === 0 && (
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
                  pending={action.isPending && action.variables?.name === name}
                  onAction={action.mutate}
                />
              ))}
            </ul>
          </section>

          {state.data !== undefined && (
            <UpdatesPanel
              updates={state.data.updates}
              checking={check.isPending}
              accepting={accept.isPending ? accept.variables : undefined}
              onCheck={() => check.mutate()}
              onAccept={accept.mutate}
            />
          )}

          {state.data !== undefined && (
            <ProfilesSection client={client} state={state.data} />
          )}
        </Route>
        <Route path="/servers/:name">
          {({ name }) => (
            <ServerDetail
              client={client}
              name={name}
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
    </>
  );
}
