import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type Client,
  type Fault,
  importPlaintextRoute,
  type SecretState,
  splitEntry,
} from '@umcp/contracts';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  type Resource,
  ResourceScope,
  useInitialLoad,
  useResource,
} from './action.tsx';
import { settingsQueryOptions } from './admin-queries.ts';
import { Alert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import {
  type EditorState,
  initialState,
  plan,
  stringify,
} from './editor-state.ts';
import {
  entryKey,
  entryQueryOptions,
  type Refusal,
  refusalOf,
  replaceEntry,
  SECRETS_KEY,
  secretsQueryOptions,
  writeSecrets,
} from './entry-api.ts';
import { EntryEditor } from './entry-editor.tsx';
import { describeIssues } from './fault-text.ts';
import { useErrorFocus } from './focus.ts';
import { useLeaveGuard } from './leave-guard.tsx';
import { problemText } from './problem-text.ts';
import {
  moveLabel,
  type ServerLabel,
  serverResource,
} from './resource-keys.ts';
import { entryEdited } from './server-detail-model.ts';
import { STATE_KEY, stateQueryOptions } from './state-query.ts';

export const secretStates = (
  secrets: { name: string; state: SecretState }[] | undefined,
) =>
  secrets === undefined
    ? undefined
    : new Map(secrets.map(({ name, state }) => [name, state]));

function Editing({
  client,
  name,
  entry,
  etag,
  invalid,
  problems,
  warnings,
  notice,
  onNotice,
  resource,
  globalIdleTimeout,
}: {
  client: Client;
  name: string;
  entry: Record<string, unknown>;
  etag: string | undefined;
  invalid: boolean;
  problems: string[];
  warnings: string[];
  notice: string | undefined;
  onNotice: (text: string | undefined) => void;
  resource: Resource<ServerLabel>;
  globalIdleTimeout: string | undefined;
}) {
  const queryClient = useQueryClient();
  const secrets = useQuery(secretsQueryOptions(client));
  const states = useMemo(
    () => secretStates(secrets.data?.secrets),
    [secrets.data],
  );
  const split = useMemo(() => splitEntry(entry, { pasted: false }), [entry]);
  const [loaded] = useState<EditorState | undefined>(() =>
    'error' in split
      ? undefined
      : initialState({
          name,
          draft: split.draft,
          rows: split.env,
          stored: true,
          json: invalid,
        }),
  );
  const [state, setState] = useState(loaded);
  useLeaveGuard(
    loaded !== undefined && state !== undefined && entryEdited(loaded, state),
    'Les modifications de l’entrée ne sont pas enregistrées : elles seront perdues.',
  );
  const [faults, setFaults] = useState<Fault[]>(() =>
    'error' in split || !invalid
      ? []
      : plan(
          initialState({
            name,
            draft: split.draft,
            rows: split.env,
            stored: true,
          }),
        ).faults,
  );
  const [message, setMessage] = useState<string>();
  const { container, focusError } = useErrorFocus<HTMLFormElement>();

  // The queries are read again inside the action: the indicator waits for the
  // screen to be up to date before it gives way.
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: STATE_KEY }),
      queryClient.invalidateQueries({ queryKey: SECRETS_KEY }),
      queryClient.invalidateQueries({ queryKey: entryKey(name) }),
    ]);

  // Through mutations, so that the MutationCache sees a refused Jeton (401).
  const write = useMutation({
    mutationFn: async (current: EditorState) => {
      const planned = plan(current);
      if (planned.faults.length > 0) return planned.faults;
      try {
        await writeSecrets(client, planned.secrets);
        await replaceEntry(client, name, planned.entry, etag);
      } catch (error) {
        if (refusalOf(error).kind === 'changed') await refresh();
        throw error;
      }
      await refresh();
      return [];
    },
  });
  const importPlaintext = useMutation({
    mutationFn: async () => {
      await client.call(importPlaintextRoute);
      await refresh();
    },
  });

  const submit = (current: EditorState) => {
    void resource.run(() => write.mutateAsync(current), {
      label: 'save',
      onStart: () => onNotice(undefined),
      onSuccess: (found) => {
        setFaults(found);
        setMessage(undefined);
        if (found.length === 0) toast.success('Entrée enregistrée.');
        else focusError();
      },
      onError: (error) => {
        const refusal: Refusal = refusalOf(error);
        if (refusal.kind === 'changed') {
          onNotice(
            "L'entrée a changé dans le fichier depuis votre lecture : elle est rechargée, vos modifications sont perdues.",
          );
        } else if (refusal.kind === 'invalid') {
          setFaults(refusal.faults);
          if (refusal.faults.length > 0) focusError();
          setMessage(
            refusal.faults.length === 0
              ? "Le Gateway a refusé l'entrée."
              : undefined,
          );
        } else {
          setMessage(refusal.message);
        }
      },
    });
  };

  const move = (lineId: number) =>
    void resource.run(() => importPlaintext.mutateAsync(), {
      label: moveLabel(lineId),
      onError: () =>
        setMessage(
          "Le Gateway n'a pas pu déplacer les valeurs dans le Coffre.",
        ),
    });

  if (state === undefined || 'error' in split) {
    return (
      <Alert variant="destructive" role="alert">
        {'error' in split ? split.error : ''}
      </Alert>
    );
  }

  return (
    <ResourceScope resource={resource}>
      <form
        ref={container}
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          submit(state);
        }}
      >
        {notice !== undefined && (
          <Alert as="output" variant="warning">
            {notice}
          </Alert>
        )}
        {message !== undefined && (
          <Alert variant="destructive" role="alert">
            {message}
          </Alert>
        )}
        {invalid && (
          <Alert variant="destructive">
            <p className="font-medium">Cette entrée est invalide :</p>
            <ul>
              {problems.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          </Alert>
        )}
        {warnings.length > 0 && (
          <Alert variant="warning">
            <p className="font-medium">Avertissements :</p>
            <ul>
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          </Alert>
        )}
        <EntryEditor
          state={state}
          onChange={setState}
          faults={faults}
          secrets={states}
          nameLocked
          onMove={move}
          moving={(lineId) => resource.working(moveLabel(lineId))}
          globalIdleTimeout={globalIdleTimeout}
        />
        <div className="flex items-center gap-3">
          <Button type="submit" working={resource.working('save')}>
            Enregistrer
          </Button>
        </div>
      </form>
    </ResourceScope>
  );
}

/** The entry in its editor, on the detail page of a server. */
export function ServerEntry({
  client,
  name,
}: {
  client: Client;
  name: string;
}) {
  const entry = useQuery(entryQueryOptions(client, name));
  const state = useQuery(stateQueryOptions(client));
  const settings = useQuery(settingsQueryOptions(client));
  const load = useInitialLoad(entry.isPending || settings.isPending);
  const resource = useResource(serverResource(name));
  const [notice, setNotice] = useState<string>();
  const invalid = state.data?.servers[name]?.state === 'invalid';
  const ofEntry = (state.data?.problems ?? []).filter(
    ({ carrier }) => carrier.kind === 'entry' && carrier.name === name,
  );
  // The heading of the list already says the entry is invalid.
  const messages = (severity: 'error' | 'warning') =>
    ofEntry
      .filter((p) => p.severity === severity)
      .flatMap((p) =>
        p.code === 'entry_invalid'
          ? describeIssues(p.message)
          : [problemText(p)],
      );

  return (
    <div aria-busy={load.busy} className="flex flex-col">
      {load.spinner && (
        <div className="flex justify-center py-8">
          <Spinner className="size-6" />
        </div>
      )}
      {!load.busy && entry.isError && (
        <Alert variant="destructive" role="alert">
          Impossible de lire l'entrée {name}.
        </Alert>
      )}
      {!load.busy && entry.data !== undefined && state.data !== undefined && (
        <Editing
          key={`${entry.data.etag}|${stringify(entry.data.entry)}`}
          client={client}
          name={name}
          entry={entry.data.entry}
          etag={entry.data.etag}
          invalid={invalid}
          problems={messages('error')}
          warnings={messages('warning')}
          notice={notice}
          onNotice={setNotice}
          resource={resource}
          globalIdleTimeout={settings.data?.idleTimeout}
        />
      )}
    </div>
  );
}
