import type { Problem, ServerState, StateServer } from '@umcp/contracts';
import { useState } from 'react';
import { toast } from 'sonner';
import { Link } from 'wouter';
import { ResourceScope, useResource } from './action.tsx';
import { DismissibleAlert } from './components/ui/alert.tsx';
import { Badge } from './components/ui/badge.tsx';
import { Button } from './components/ui/button.tsx';
import { Switch } from './components/ui/switch.tsx';
import { ago } from './format.ts';
import { STATE_LABELS } from './labels.ts';
import { problemText } from './problems-banner.tsx';
import { serverResource } from './resource-keys.ts';
import {
  CONFIG_NOT_RELOADED_TEXT,
  ConfigNotReloaded,
  type ServerAction,
} from './state-query.ts';

type BadgeVariant =
  | 'success'
  | 'warning'
  | 'destructive'
  | 'secondary'
  | 'outline';

const STATE_VARIANTS: Record<ServerState, BadgeVariant> = {
  sleeping: 'secondary',
  starting: 'warning',
  running: 'success',
  stopping: 'warning',
  crashed: 'warning',
  failed: 'destructive',
  config_missing: 'destructive',
  invalid: 'destructive',
  disabled: 'outline',
};

/** `disabled` and `invalid` have no process: the API answers 404 to restart and stop. */
const LAUNCHABLE: ReadonlySet<ServerState> = new Set([
  'sleeping',
  'starting',
  'running',
  'stopping',
  'crashed',
  'failed',
  'config_missing',
]);

const HOLDS_A_PROCESS: ReadonlySet<ServerState> = new Set([
  'starting',
  'running',
  'stopping',
]);

const ACTION_VERBS: Record<ServerAction['kind'], string> = {
  restart: 'relancer',
  stop: 'arrêter',
  enable: 'activer',
  disable: 'désactiver',
};

export const serverRowId = (name: string) => `server-${name}`;

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-(color:--muted-foreground)">{label}</dt>
      <dd className="text-sm tabular-nums">{value}</dd>
    </div>
  );
}

function ProblemDot({ problems }: { problems: readonly Problem[] }) {
  if (problems.length === 0) return null;
  const hasError = problems.some(({ severity }) => severity === 'error');
  const label = `${problems.length} ${problems.length > 1 ? 'problèmes' : 'problème'}`;
  return (
    <span
      role="img"
      aria-label={label}
      title={problems.map(problemText).join('\n')}
      className={`size-2.5 shrink-0 rounded-full ${hasError ? 'bg-(color:--destructive)' : 'bg-(color:--warning)'}`}
    />
  );
}

export function ServerRow({
  name,
  server,
  problems,
  perform,
}: {
  name: string;
  server: StateServer;
  problems: readonly Problem[];
  /** Runs an action on this server and settles once the screen is up to date. */
  perform: (action: ServerAction) => Promise<void>;
}) {
  const resource = useResource(serverResource(name));
  const [failed, setFailed] = useState<{
    kind: ServerAction['kind'];
    error: unknown;
  }>();
  const launchable = LAUNCHABLE.has(server.state);
  const enabled = server.state !== 'disabled';
  const toggleLabel = `${enabled ? 'Désactiver' : 'Activer'} ${name}`;

  const act = (kind: ServerAction['kind']) => {
    setFailed(undefined);
    void resource.run(() => perform({ name, kind }), {
      label: kind,
      // A restart leaves the state as it was: only a toast says it happened.
      onSuccess: () => {
        if (kind === 'restart') toast.success(`${name} relancé.`);
      },
      onError: (error) => setFailed({ kind, error }),
    });
  };

  return (
    <li
      id={serverRowId(name)}
      tabIndex={-1}
      className="flex flex-col gap-3 rounded-xl border bg-(color:--card) p-4 text-(color:--card-foreground) outline-none focus:ring-2 focus:ring-(color:--ring)"
    >
      <ResourceScope resource={resource}>
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-6">
          <div className="flex min-w-0 items-center gap-3 md:w-auto md:shrink-0">
            <Switch
              checked={enabled}
              working={
                resource.working('enable') || resource.working('disable')
              }
              aria-label={toggleLabel}
              onCheckedChange={() => act(enabled ? 'disable' : 'enable')}
            />
            <h3 className="truncate font-medium">
              <Link
                href={`/servers/${encodeURIComponent(name)}`}
                title={name}
                className="hover:underline"
              >
                {name}
              </Link>
            </h3>
            <ProblemDot problems={problems} />
            <Badge
              variant={STATE_VARIANTS[server.state]}
              className="ml-auto md:ml-0"
            >
              {STATE_LABELS[server.state]}
            </Badge>
          </div>
          <dl className="grid flex-1 grid-cols-4 gap-3">
            <Stat
              label="RAM"
              value={
                server.memory_mib === undefined
                  ? '—'
                  : `${server.memory_mib} Mio`
              }
            />
            <Stat label="Tools" value={String(server.tools ?? 0)} />
            <Stat
              label="Appels en cours"
              value={String(server.in_flight ?? 0)}
            />
            <Stat label="Crashs" value={String(server.crashes ?? 0)} />
            {server.last_error_at !== undefined && (
              <div className="col-span-4 text-xs text-(color:--muted-foreground)">
                dernière erreur {ago(server.last_error_at, Date.now())}
              </div>
            )}
          </dl>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!launchable}
              working={resource.working('restart')}
              aria-label={`Relancer ${name}`}
              onClick={() => act('restart')}
            >
              Relancer
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!HOLDS_A_PROCESS.has(server.state)}
              working={resource.working('stop')}
              aria-label={`Arrêter ${name}`}
              onClick={() => act('stop')}
            >
              Arrêter
            </Button>
          </div>
        </div>
      </ResourceScope>
      {failed !== undefined && (
        <DismissibleAlert
          label={`Fermer l'erreur de ${name}`}
          onDismiss={() => setFailed(undefined)}
        >
          {failed.error instanceof ConfigNotReloaded
            ? CONFIG_NOT_RELOADED_TEXT
            : `Impossible de ${ACTION_VERBS[failed.kind]} ${name}.`}
        </DismissibleAlert>
      )}
    </li>
  );
}
