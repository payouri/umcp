import type { Problem, ServerState, StateServer } from '@umcp/contracts';
import { CircleAlert } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Link } from 'wouter';
import { ResourceScope, useResource } from './action.tsx';
import { DismissibleAlert } from './components/ui/alert.tsx';
import { STATE_COLORS } from './components/ui/badge.tsx';
import { Button } from './components/ui/button.tsx';
import { Switch } from './components/ui/switch.tsx';
import { ago } from './format.ts';
import { STATE_LABELS, STATE_VARIANTS } from './labels.ts';
import { cn } from './lib/utils.ts';
import { problemText } from './problems-banner.tsx';
import { serverResource } from './resource-keys.ts';
import {
  CONFIG_NOT_RELOADED_TEXT,
  ConfigNotReloaded,
  type ServerAction,
} from './state-query.ts';

/** A state in a list row: the light then its label, with no pill. */
export function StateLabel({
  state,
  className,
}: {
  state: ServerState;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'led inline-flex items-center gap-1.5 text-sm font-medium',
        STATE_COLORS[STATE_VARIANTS[state]].led,
        STATE_COLORS[STATE_VARIANTS[state]].text,
        className,
      )}
    >
      {STATE_LABELS[state]}
    </span>
  );
}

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

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="flex flex-col items-end text-right" title={hint}>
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
    <span title={problems.map(problemText).join('\n')} className="shrink-0">
      <span className="sr-only">{label}</span>
      <CircleAlert
        aria-hidden
        className={cn(
          'size-4',
          hasError ? 'text-(color:--destructive)' : 'text-(color:--warning)',
        )}
      />
    </span>
  );
}

export function ServerRow({
  name,
  server,
  problems,
  now,
  perform,
}: {
  name: string;
  server: StateServer;
  problems: readonly Problem[];
  /** When the state was read, the reference for "il y a …". */
  now: number;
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

  const attention = server.state === 'failed';

  return (
    <li
      id={serverRowId(name)}
      tabIndex={-1}
      data-attention={attention || undefined}
      className={cn(
        'relative flex flex-col gap-3 border-b px-4 py-3 outline-none first:rounded-t-(--radius-card) last:rounded-b-(--radius-card) last:border-b-0 focus:outline-2 focus:-outline-offset-2 focus:outline-(color:--ring)',
        attention &&
          'ring-1 ring-(color:--destructive) ring-inset shadow-[0_0_calc(18px*var(--halo))_calc(-6px*var(--halo))_var(--destructive)]',
      )}
    >
      <ResourceScope resource={resource}>
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-6">
          <div className="flex min-w-0 items-center gap-3 md:flex-1">
            <Switch
              checked={enabled}
              working={
                resource.working('enable') || resource.working('disable')
              }
              aria-label={toggleLabel}
              onCheckedChange={() => act(enabled ? 'disable' : 'enable')}
            />
            <h3 className="min-w-0 truncate mono-inline font-medium">
              <Link
                href={`/servers/${encodeURIComponent(name)}`}
                title={name}
                className="focus-ring rounded-(--radius) outline-none hover:underline"
              >
                {name}
              </Link>
            </h3>
            <ProblemDot problems={problems} />
            <StateLabel
              state={server.state}
              className="ml-auto shrink-0 md:ml-0 md:w-36"
            />
          </div>
          <dl className="grid grid-cols-4 gap-3 md:shrink-0 md:grid-cols-[minmax(4rem,auto)_minmax(3rem,auto)_minmax(6.5rem,auto)_minmax(3rem,auto)]">
            <Stat
              label={
                server.memory_includes_page_cache ? 'RAM conteneur' : 'RAM'
              }
              hint={
                server.memory_includes_page_cache
                  ? 'Lue dans la cgroup du conteneur (memory.current) : elle compte le cache de pages, donc elle dépasse le PSS des autres serveurs.'
                  : undefined
              }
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
      {server.last_error_at !== undefined && (
        <p className="text-xs text-(color:--muted-foreground)">
          dernière erreur {ago(server.last_error_at, now)}
        </p>
      )}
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
