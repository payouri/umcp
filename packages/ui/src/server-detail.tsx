import { useQuery } from '@tanstack/react-query';
import type {
  Client,
  Problem,
  RuntimeError,
  StateServer,
} from '@umcp/contracts';
import { Copy } from 'lucide-react';
import { type ReactNode, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useLocation } from 'wouter';
import { ResourceScope, useInitialLoad, useResource } from './action.tsx';
import { BackLink } from './back-link.tsx';
import { Alert } from './components/ui/alert.tsx';
import { Badge } from './components/ui/badge.tsx';
import { Button } from './components/ui/button.tsx';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from './components/ui/card.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { ago, duration } from './format.ts';
import { LEVEL_LABELS, STATE_LABELS, STATE_VARIANTS } from './labels.ts';
import { problemText } from './problems-banner.tsx';
import { RemoveServer } from './remove-server.tsx';
import { serverResource } from './resource-keys.ts';
import { describeRuntimeError } from './runtime-error-text.ts';
import { ServerEntry } from './server-page.tsx';
import { errorsQueryOptions } from './state-query.ts';

const CRASH_CAUSES = {
  exit: 'le process s’est arrêté',
  hang: 'le serveur ne répondait plus aux pings',
  start: 'échec au démarrage',
} as const;

const empty = (text: string) => (
  <p className="text-sm text-(color:--muted-foreground)">{text}</p>
);

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2">{children}</CardContent>
    </Card>
  );
}

function SnapshotSection({
  server,
  discoveryFailed,
  now,
}: {
  server: StateServer;
  discoveryFailed: Problem | undefined;
  now: number;
}) {
  const { snapshot } = server;
  return (
    <Section title="Instantané">
      {discoveryFailed !== undefined && (
        <>
          <p className="text-sm font-medium text-(color:--destructive)">
            Découverte en échec : aucun tool exposé
          </p>
          <p className="text-sm text-(color:--muted-foreground)">
            {problemText(discoveryFailed)}
          </p>
        </>
      )}
      {discoveryFailed === undefined &&
        snapshot === undefined &&
        empty('Pas encore découvert.')}
      {discoveryFailed === undefined && snapshot !== undefined && (
        <>
          <p className="text-sm">
            {snapshot.tools.length}{' '}
            {snapshot.tools.length > 1 ? 'tools' : 'tool'}, dernière Découverte{' '}
            {ago(snapshot.at, now)}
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
        </>
      )}
    </Section>
  );
}

function CopyStderr({ text }: { text: string }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success('Fin de stderr copiée.');
    } catch {
      toast.error('Impossible de copier.');
    }
  };
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="absolute top-2 right-2"
      aria-label="Copier la fin de stderr"
      onClick={() => void copy()}
    >
      <Copy aria-hidden />
      Copier
    </Button>
  );
}

function CrashSection({ server, now }: { server: StateServer; now: number }) {
  const crash = server.last_crash;
  if (crash === undefined) {
    return <Section title="Dernier crash">{empty('Aucun crash.')}</Section>;
  }
  const ending =
    crash.signal !== null
      ? `signal ${crash.signal}`
      : crash.code !== null
        ? `code de sortie ${crash.code}`
        : undefined;
  const stderr = crash.stderr_tail.join('\n');
  return (
    <Section title="Dernier crash">
      <p className="text-sm">
        {ago(crash.at, now)} : {CRASH_CAUSES[crash.cause]}
        {ending !== undefined && ` (${ending})`}.{' '}
        {server.crashes !== undefined && server.crashes > 0 && (
          <span className="text-(color:--muted-foreground)">
            {server.crashes} {server.crashes > 1 ? 'crashs' : 'crash'} de suite.
          </span>
        )}
      </p>
      {crash.stderr_tail.length === 0 ? (
        empty(
          server.state === 'crashed' || server.state === 'failed'
            ? 'Le process n’a rien écrit sur stderr.'
            : 'Pas de sortie d’erreur gardée : le serveur a redémarré depuis.',
        )
      ) : (
        <div className="relative">
          <pre
            role="log"
            aria-label="Fin de stderr"
            className="max-h-64 overflow-auto rounded-(--radius) border bg-(color:--background) p-3 pr-24 mono-inline leading-normal break-words whitespace-pre-wrap"
          >
            {stderr}
          </pre>
          <CopyStderr text={stderr} />
        </div>
      )}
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
  const load = useInitialLoad(loading);
  const idle = !load.busy;
  const newestFirst = idle ? [...errors].reverse() : [];
  return (
    <Section title="Erreurs récentes">
      <div aria-busy={load.busy} className="flex flex-col gap-2">
        {load.spinner && (
          <div className="flex justify-center py-8">
            <Spinner className="size-6" />
          </div>
        )}
        {idle && failed && (
          <Alert variant="destructive" role="alert">
            Impossible de lire les erreurs d’exécution.
          </Alert>
        )}
        {idle &&
          !failed &&
          newestFirst.length === 0 &&
          empty('Aucune erreur d’exécution.')}
        <ul className="flex flex-col divide-y">
          {newestFirst.map((error) => (
            <li key={error.seq} className="flex flex-col gap-0.5 py-2 text-sm">
              <span className="text-xs text-(color:--muted-foreground)">
                {ago(error.at, now)}, niveau {LEVEL_LABELS[error.level]}
              </span>
              <span className="break-words">{describeRuntimeError(error)}</span>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

function CallsSection({ server }: { server: StateServer }) {
  return (
    <Section title="Appels en cours">
      {server.calls.length === 0 && empty('Aucun appel en cours.')}
      <ul className="flex flex-col divide-y">
        {server.calls.map((call) => (
          <li
            key={call.id}
            className="flex flex-wrap items-center gap-x-4 gap-y-1 py-2 text-sm"
          >
            <span>
              <span className="text-(color:--muted-foreground)">Jeton </span>
              <span className="mono-inline">{call.token ?? 'inconnu'}</span>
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
  const [, navigate] = useLocation();
  const [removing, setRemoving] = useState(false);
  const lastSeq = server?.last_error_seq;
  const load = useInitialLoad(loading);
  const resource = useResource(serverResource(name));

  // Opening the page marks the errors seen, and so does each new one while it stays open.
  useEffect(() => {
    if (lastSeq !== undefined) markSeen(name, lastSeq);
  }, [name, lastSeq, markSeen]);

  const reading = lastSeq !== undefined && lastSeq > 0;
  const errors = useQuery({
    ...errorsQueryOptions(client, name, lastSeq ?? 0),
    enabled: reading,
  });

  if (load.busy) {
    return (
      <div className="flex flex-col gap-3">
        <BackLink />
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
        {loaded && <p>Aucun serveur ne s’appelle {name}.</p>}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <BackLink />
      <ResourceScope resource={resource}>
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="font-mono text-xl font-semibold break-all">{name}</h2>
          <Badge variant={STATE_VARIANTS[server.state]}>
            {STATE_LABELS[server.state]}
          </Badge>
          <Button
            variant="outline"
            size="sm"
            className="ml-auto"
            disabled={removing}
            onClick={() => setRemoving(true)}
          >
            Retirer
          </Button>
        </div>
      </ResourceScope>
      {removing && (
        <RemoveServer
          client={client}
          name={name}
          onCancel={() => setRemoving(false)}
          onRemoved={() => navigate('/')}
        />
      )}
      <ServerEntry client={client} name={name} />
      <SnapshotSection
        server={server}
        discoveryFailed={problems.find(
          ({ code, carrier }) =>
            code === 'discovery_failed' && carrier.name === name,
        )}
        now={now}
      />
      <CrashSection server={server} now={now} />
      <ErrorsSection
        errors={reading ? (errors.data?.errors ?? []) : []}
        loading={reading && errors.isPending}
        failed={reading && errors.isError && errors.data === undefined}
        now={now}
      />
      <CallsSection server={server} />
    </div>
  );
}
