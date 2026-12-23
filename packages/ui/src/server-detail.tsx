import { useQuery } from '@tanstack/react-query';
import type {
  Client,
  Problem,
  RuntimeError,
  StateServer,
} from '@umcp/contracts';
import { ChevronDown, Copy } from 'lucide-react';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useLocation } from 'wouter';
import { type Resource, ResourceScope, useInitialLoad } from './action.tsx';
import { BackLink } from './back-link.tsx';
import { Alert } from './components/ui/alert.tsx';
import { Badge } from './components/ui/badge.tsx';
import { Button } from './components/ui/button.tsx';
import { Card, CardContent, CardHeader } from './components/ui/card.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { crashCause } from './crash-text.ts';
import { ago, duration } from './format.ts';
import { useTexts } from './i18n/context.tsx';
import { cn } from './lib/utils.ts';
import { PageTitle } from './page-title.tsx';
import { RemoveServer } from './remove-server.tsx';
import type { ServerLabel } from './resource-keys.ts';
import { describeRuntimeError } from './runtime-error-text.ts';
import {
  ActionFailure,
  ATTENTION_CLASSES,
  EnabledSwitch,
  ProcessButtons,
  type ServerControl,
  useServerControl,
} from './server-controls.tsx';
import {
  type DetailSection,
  detailSections,
  headerCause,
  entryOpensOnLoad,
  nextEntryOpen,
  type ReasonPart,
  serverReason,
} from './server-detail-model.ts';
import { StateLabel } from './server-list.tsx';
import { ServerEntry } from './server-page.tsx';
import { errorsQueryOptions, useServerAction } from './state-query.ts';

const muted = (text: ReactNode) => (
  <p className="text-sm text-(color:--muted-foreground)">{text}</p>
);

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <h2 className="text-base leading-tight font-semibold">{title}</h2>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">{children}</CardContent>
    </Card>
  );
}

function CopyStderr({ text }: { text: string }) {
  const t = useTexts();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t.servers.stderrCopied);
    } catch {
      toast.error(t.servers.copyFailed);
    }
  };
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="absolute top-2 right-2"
      aria-label={t.servers.copyStderr}
      onClick={() => void copy()}
    >
      <Copy aria-hidden />
      {t.servers.copy}
    </Button>
  );
}

/** The last crash: when, why, how it ended, then the end of its stderr. */
function CrashDetails({
  server,
  crash,
  now,
}: {
  server: StateServer;
  crash: NonNullable<StateServer['last_crash']>;
  now: number;
}) {
  const t = useTexts();
  const stderr = crash.stderr_tail.join('\n');
  const log = useRef<HTMLPreElement>(null);

  // The cause of a crash is usually in the last lines: the tail opens on them.
  useEffect(() => {
    if (log.current !== null) log.current.scrollTop = log.current.scrollHeight;
  }, [stderr]);

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm">
        {t.servers.lastCrashAt(ago(t, crash.at, now), crashCause(t, crash))}{' '}
        {server.crashes !== undefined && server.crashes > 0 && (
          <span className="text-(color:--muted-foreground)">
            {t.servers.inARow(server.crashes)}
          </span>
        )}
      </p>
      {crash.stderr_tail.length === 0 ? (
        muted(
          server.state === 'crashed' || server.state === 'failed'
            ? t.servers.noStderr
            : t.servers.stderrGone,
        )
      ) : (
        <div className="relative">
          <pre
            ref={log}
            role="log"
            aria-label={t.servers.stderr}
            className="max-h-64 overflow-auto rounded-(--radius) border bg-(color:--background) p-3 pr-24 mono-inline leading-normal break-words whitespace-pre-wrap"
          >
            {stderr}
          </pre>
          <CopyStderr text={stderr} />
        </div>
      )}
    </div>
  );
}

const reasonNodes = (parts: readonly ReasonPart[]) =>
  parts.map((part) =>
    typeof part === 'string' ? (
      part
    ) : (
      <span key={part.mono} className="mono-inline">
        {part.mono}
      </span>
    ),
  );

/**
 * The state first: the name, the state, why, and in `crashed` and `failed`
 * the crash that holds it down, with the actions beside them.
 */
function StateHeader({
  name,
  server,
  discoveryFailed,
  control,
  now,
}: {
  name: string;
  server: StateServer;
  discoveryFailed: Problem | undefined;
  control: ServerControl;
  now: number;
}) {
  const t = useTexts();
  const failed = server.state === 'failed';
  const crash =
    server.state === 'crashed' || failed ? server.last_crash : undefined;
  const cause = headerCause(t, server, discoveryFailed);
  return (
    <section
      aria-labelledby="server-name"
      data-attention={failed || undefined}
      className={cn(
        'flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) px-5 py-4 text-(color:--card-foreground)',
        failed && ATTENTION_CLASSES,
      )}
    >
      <ResourceScope resource={control.resource}>
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:gap-6">
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 md:flex-1">
            <PageTitle
              id="server-name"
              title={name}
              className="min-w-0 font-mono break-all"
            />
            <StateLabel state={server.state} className="shrink-0" />
          </div>
          <div className="flex items-center gap-4">
            <EnabledSwitch name={name} server={server} control={control} />
            <ProcessButtons
              name={name}
              server={server}
              control={control}
              restartPrimary={failed}
            />
          </div>
        </div>
      </ResourceScope>
      <div className="flex flex-col gap-1">
        <p className="text-sm">
          {reasonNodes(serverReason(t, server, discoveryFailed))}
        </p>
        {cause !== undefined && muted(t.servers.cause(reasonNodes(cause)))}
      </div>
      {crash !== undefined && (
        <CrashDetails server={server} crash={crash} now={now} />
      )}
      <ActionFailure name={name} control={control} />
    </section>
  );
}

function SnapshotSection({
  snapshot,
  now,
}: {
  snapshot: NonNullable<StateServer['snapshot']>;
  now: number;
}) {
  const t = useTexts();
  return (
    <Section title={t.servers.snapshot}>
      <p className="text-sm text-(color:--muted-foreground)">
        {t.servers.snapshotHint}
      </p>
      <p className="text-sm">
        {t.servers.snapshotAge(snapshot.tools.length, ago(t, snapshot.at, now))}
      </p>
      <ul className="flex flex-wrap gap-1.5">
        {snapshot.tools.map((tool) => (
          <li key={tool.name}>
            <Badge
              variant="neutral"
              className="font-mono"
              title={tool.description}
            >
              {tool.name}
            </Badge>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function ErrorsSection({
  errors,
  loading,
  failed,
  now,
}: {
  errors: readonly RuntimeError[];
  /** The first read is in flight: nothing is known yet. */
  loading: boolean;
  failed: boolean;
  now: number;
}) {
  const t = useTexts();
  const load = useInitialLoad(loading);
  const idle = !load.busy;
  const newestFirst = idle ? [...errors].reverse() : [];
  return (
    <Section title={t.servers.recentErrors}>
      <div aria-busy={load.busy} className="flex flex-col gap-2">
        {load.spinner && (
          <div className="flex justify-center py-8">
            <Spinner className="size-6" />
          </div>
        )}
        {idle && failed && (
          <Alert variant="destructive" role="alert">
            {t.servers.errorsUnread}
          </Alert>
        )}
        <ul className="flex flex-col divide-y">
          {newestFirst.map((error) => (
            <li key={error.seq} className="flex flex-col gap-0.5 py-2 text-sm">
              <span className="text-xs text-(color:--muted-foreground)">
                {t.servers.errorLine(
                  ago(t, error.at, now),
                  t.states.level[error.level],
                )}
              </span>
              <span className="break-words">
                {describeRuntimeError(t, error)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

function CallsSection({ calls }: { calls: StateServer['calls'] }) {
  const t = useTexts();
  return (
    <Section title={t.servers.calls}>
      <ul className="flex flex-col divide-y">
        {calls.map((call) => (
          <li
            key={call.id}
            className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm"
          >
            <span>
              <span className="text-(color:--muted-foreground)">
                {t.servers.callToken(
                  <span className="mono-inline text-(color:--foreground)">
                    {call.token ?? t.servers.unknownToken}
                  </span>,
                )}
              </span>
            </span>
            <span className="mono-inline font-medium">{call.tool}</span>
            <span className="ml-auto tabular-nums">
              {duration(call.elapsed_ms)}
            </span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** « Ce qui s'est passé »: the sections that hold something, the empty ones on one line. */
function History({
  client,
  name,
  server,
  discoveryFailed,
  now,
}: {
  client: Client;
  name: string;
  server: StateServer;
  discoveryFailed: boolean;
  now: number;
}) {
  const t = useTexts();
  const lastSeq = server.last_error_seq;
  const reading = lastSeq > 0;
  const errors = useQuery({
    ...errorsQueryOptions(client, name, lastSeq),
    enabled: reading,
  });
  const list = reading ? (errors.data?.errors ?? []) : [];
  const loading = reading && errors.isPending;
  const failed = reading && errors.isError && errors.data === undefined;
  const { shown, empty } = detailSections(t, {
    server,
    discoveryFailed,
    errors: { count: list.length, loading, failed },
  });

  const section = (kind: DetailSection) => {
    switch (kind) {
      case 'errors':
        return (
          <ErrorsSection
            key={kind}
            errors={list}
            loading={loading}
            failed={failed}
            now={now}
          />
        );
      case 'crash':
        return (
          server.last_crash !== undefined && (
            <Section key={kind} title={t.servers.lastCrash}>
              <CrashDetails
                server={server}
                crash={server.last_crash}
                now={now}
              />
            </Section>
          )
        );
      case 'calls':
        return <CallsSection key={kind} calls={server.calls} />;
      case 'snapshot':
        return (
          server.snapshot !== undefined && (
            <SnapshotSection key={kind} snapshot={server.snapshot} now={now} />
          )
        );
    }
  };

  return (
    <section aria-label={t.servers.history} className="flex flex-col gap-4">
      {shown.map(section)}
      {empty !== undefined && muted(t.servers.nothingLine(empty))}
    </section>
  );
}

/**
 * The entry, folded on one line. It opens on its own when the state needs
 * the fix, and never folds on its own: folded, the form stays mounted, so a
 * draft survives.
 */
function EntrySection({
  client,
  name,
  server,
  resource,
}: {
  client: Client;
  name: string;
  server: StateServer;
  resource: Resource<ServerLabel>;
}) {
  const t = useTexts();
  const [, navigate] = useLocation();
  const [open, setOpen] = useState(() => entryOpensOnLoad(server.state));
  const [lastState, setLastState] = useState(server.state);
  const [removing, setRemoving] = useState(false);
  const bodyId = useId();

  if (lastState !== server.state) {
    setLastState(server.state);
    setOpen(nextEntryOpen(open, lastState, server.state));
  }

  return (
    <section
      aria-labelledby={`${bodyId}-title`}
      className="flex flex-col rounded-(--radius-card) border bg-(color:--card) text-(color:--card-foreground)"
    >
      <div className="flex items-center gap-3 px-5 py-3">
        <h2
          id={`${bodyId}-title`}
          className="text-base leading-tight font-semibold"
        >
          {t.servers.entry}
        </h2>
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown
            aria-hidden
            className={cn(
              'transition-transform duration-150',
              open && 'rotate-180',
            )}
          />
          {open ? t.servers.fold : t.servers.edit}
        </Button>
      </div>
      <div
        id={bodyId}
        hidden={!open}
        className="flex flex-col gap-5 border-t px-5 pt-5 pb-5"
      >
        <ServerEntry client={client} name={name} />
        <div className="flex flex-col gap-3 border-t pt-5">
          <ResourceScope resource={resource}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <p className="text-sm text-(color:--muted-foreground)">
                {t.servers.removeHint}
              </p>
              <Button
                variant="outline"
                size="sm"
                className="ml-auto"
                onClick={() => setRemoving(true)}
              >
                {t.servers.remove}
              </Button>
            </div>
          </ResourceScope>
          {removing && (
            <RemoveServer
              client={client}
              name={name}
              onClose={() => setRemoving(false)}
              onRemoved={() => navigate('/')}
            />
          )}
        </div>
      </div>
    </section>
  );
}

export function ServerDetail({
  client,
  name,
  loading,
  loaded,
  server,
  problems,
  now,
  markSeen,
}: {
  client: Client;
  name: string;
  /** The state is read for the first time. */
  loading: boolean;
  /** The state has been read once, so an absent server really is absent. */
  loaded: boolean;
  server: StateServer | undefined;
  problems: readonly Problem[];
  /** When the state was read, the reference for "il y a …". */
  now: number;
  markSeen: (name: string, seq: number) => void;
}) {
  const t = useTexts();
  const lastSeq = server?.last_error_seq;
  const load = useInitialLoad(loading);
  const control = useServerControl(name, useServerAction(client));

  // Opening the page marks the errors seen, and so does each new one while it stays open.
  useEffect(() => {
    if (lastSeq !== undefined) markSeen(name, lastSeq);
  }, [name, lastSeq, markSeen]);

  if (load.busy) {
    return (
      <div className="flex flex-col gap-3">
        <BackLink />
        <PageTitle title={name} className="font-mono break-all" />
        <div aria-busy="true" className="flex justify-center py-8">
          {load.spinner && <Spinner className="size-6" />}
        </div>
      </div>
    );
  }

  if (server === undefined) {
    return (
      <div className="flex flex-col gap-3">
        <BackLink />
        <PageTitle title={name} className="font-mono break-all" />
        {loaded && <p>{t.servers.unknownServer(name)}</p>}
      </div>
    );
  }

  const discoveryFailed = problems.find(
    ({ code, carrier }) => code === 'discovery_failed' && carrier.name === name,
  );

  return (
    <div className="flex flex-col gap-4">
      <BackLink />
      <StateHeader
        name={name}
        server={server}
        discoveryFailed={discoveryFailed}
        control={control}
        now={now}
      />
      <History
        client={client}
        name={name}
        server={server}
        discoveryFailed={discoveryFailed !== undefined}
        now={now}
      />
      <EntrySection
        client={client}
        name={name}
        server={server}
        resource={control.resource}
      />
    </div>
  );
}
