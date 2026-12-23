import type { Problem, ServerState, StateServer } from '@umcp/contracts';
import { CircleAlert } from 'lucide-react';
import { Link } from 'wouter';
import { ResourceScope } from './action.tsx';
import { STATE_COLORS } from './components/ui/badge.tsx';
import { crashRowReason } from './crash-text.ts';
import { ago } from './format.ts';
import { useTexts } from './i18n/context.tsx';
import { STATE_VARIANTS } from './labels.ts';
import { cn } from './lib/utils.ts';
import { problemText } from './problem-text.ts';
import {
  ActionFailure,
  ATTENTION_CLASSES,
  EnabledSwitch,
  ProcessButtons,
  useServerControl,
} from './server-controls.tsx';
import type { ServerAction } from './state-query.ts';

/** A state in a list row: the light then its label, with no pill. */
export function StateLabel({
  state,
  className,
}: {
  state: ServerState;
  className?: string;
}) {
  const t = useTexts();
  return (
    <span
      className={cn(
        'led inline-flex items-center gap-1.5 text-sm font-medium',
        STATE_COLORS[STATE_VARIANTS[state]].led,
        STATE_COLORS[STATE_VARIANTS[state]].text,
        className,
      )}
    >
      {t.states.server[state]}
    </span>
  );
}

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
  const t = useTexts();
  if (problems.length === 0) return null;
  const hasError = problems.some(({ severity }) => severity === 'error');
  return (
    <span
      title={problems.map((problem) => problemText(t, problem)).join('\n')}
      className="shrink-0"
    >
      <span className="sr-only">{t.problems.count(problems.length)}</span>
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
  const t = useTexts();
  const control = useServerControl(name, perform);

  const attention = server.state === 'failed';
  const reason = crashRowReason(t, server, now);

  return (
    <li
      id={serverRowId(name)}
      tabIndex={-1}
      data-attention={attention || undefined}
      className={cn(
        'relative flex flex-col gap-3 border-b px-4 py-3 outline-none first:rounded-t-(--radius-card) last:rounded-b-(--radius-card) last:border-b-0 focus:outline-2 focus:-outline-offset-2 focus:outline-(color:--ring)',
        attention && ATTENTION_CLASSES,
      )}
    >
      <ResourceScope resource={control.resource}>
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-6">
          <div className="flex min-w-0 items-center gap-3 md:flex-1">
            <EnabledSwitch name={name} server={server} control={control} />
            <h2 className="min-w-0 truncate mono-inline font-medium">
              <Link
                href={`/servers/${encodeURIComponent(name)}`}
                title={name}
                className="focus-ring rounded-(--radius) outline-none hover:underline"
              >
                {name}
              </Link>
            </h2>
            <ProblemDot problems={problems} />
            <StateLabel
              state={server.state}
              className="ml-auto shrink-0 md:ml-0 md:w-36"
            />
          </div>
          <dl className="grid grid-cols-4 gap-3 md:shrink-0 md:grid-cols-[minmax(4rem,auto)_minmax(3rem,auto)_minmax(6.5rem,auto)_minmax(3rem,auto)]">
            <Stat
              label={
                server.memory_includes_page_cache
                  ? t.servers.containerRam
                  : t.servers.ram
              }
              hint={
                server.memory_includes_page_cache
                  ? t.servers.containerRamHint
                  : undefined
              }
              value={
                server.memory_mib === undefined
                  ? '—'
                  : t.servers.mib(server.memory_mib)
              }
            />
            <Stat label={t.servers.tools} value={String(server.tools ?? 0)} />
            <Stat
              label={t.servers.calls}
              value={String(server.in_flight ?? 0)}
            />
            <Stat
              label={t.servers.crashes}
              value={String(server.crashes ?? 0)}
            />
          </dl>
          <ProcessButtons name={name} server={server} control={control} />
        </div>
      </ResourceScope>
      {reason !== undefined ? (
        <p
          title={reason}
          className="text-xs break-words text-(color:--muted-foreground) md:truncate"
        >
          {reason}
        </p>
      ) : (
        server.last_error_at !== undefined && (
          <p className="text-xs text-(color:--muted-foreground)">
            {t.servers.lastError(ago(t, server.last_error_at, now))}
          </p>
        )
      )}
      <ActionFailure name={name} control={control} />
    </li>
  );
}
