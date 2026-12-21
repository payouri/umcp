import type { ServerState, StateServer } from '@umcp/contracts';
import { useState } from 'react';
import { toast } from 'sonner';
import { type Resource, useResource } from './action.tsx';
import { DismissibleAlert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import { Switch } from './components/ui/switch.tsx';
import { type ServerLabel, serverResource } from './resource-keys.ts';
import {
  CONFIG_NOT_RELOADED_TEXT,
  ConfigNotReloaded,
  type ServerAction,
} from './state-query.ts';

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

/** The ring and halo of a `failed` server, on its list row and on its page. */
export const ATTENTION_CLASSES =
  'ring-1 ring-(color:--destructive) ring-inset shadow-[0_0_calc(18px*var(--halo))_calc(-6px*var(--halo))_var(--destructive)]';

export interface ServerControl {
  resource: Resource<ServerLabel>;
  act: (kind: ServerAction['kind']) => void;
  failed: { kind: ServerAction['kind']; error: unknown } | undefined;
  dismiss: () => void;
}

/**
 * The actions on one server, on the server's resource: the list row and the
 * server's page drive it the same way, and block each other.
 */
export function useServerControl(
  name: string,
  /** Runs an action on this server and settles once the screen is up to date. */
  perform: (action: ServerAction) => Promise<void>,
): ServerControl {
  const resource = useResource(serverResource(name));
  const [failed, setFailed] = useState<ServerControl['failed']>();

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

  return { resource, act, failed, dismiss: () => setFailed(undefined) };
}

export function EnabledSwitch({
  name,
  server,
  control: { resource, act },
}: {
  name: string;
  server: StateServer;
  control: ServerControl;
}) {
  const enabled = server.state !== 'disabled';
  return (
    <Switch
      checked={enabled}
      working={resource.working('enable') || resource.working('disable')}
      aria-label={`${enabled ? 'Désactiver' : 'Activer'} ${name}`}
      onCheckedChange={() => act(enabled ? 'disable' : 'enable')}
    />
  );
}

export function ProcessButtons({
  name,
  server,
  control: { resource, act },
  restartPrimary = false,
}: {
  name: string;
  server: StateServer;
  control: ServerControl;
  /** Relancer is the way out of the state: it takes the primary look. */
  restartPrimary?: boolean;
}) {
  return (
    <div className="flex gap-2">
      <Button
        variant={restartPrimary ? 'default' : 'outline'}
        size="sm"
        disabled={!LAUNCHABLE.has(server.state)}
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
  );
}

export function ActionFailure({
  name,
  control: { failed, dismiss },
}: {
  name: string;
  control: ServerControl;
}) {
  if (failed === undefined) return null;
  return (
    <DismissibleAlert label={`Fermer l'erreur de ${name}`} onDismiss={dismiss}>
      {failed.error instanceof ConfigNotReloaded
        ? CONFIG_NOT_RELOADED_TEXT
        : `Impossible de ${ACTION_VERBS[failed.kind]} ${name}.`}
    </DismissibleAlert>
  );
}
