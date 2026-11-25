import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type Client,
  type Fault,
  importPlaintextRoute,
  type SecretState,
  splitEntry,
} from '@umcp/contracts';
import { useMemo, useState } from 'react';
import { Alert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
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
import { STATE_KEY, stateQueryOptions } from './state-query.ts';

export const secretStates = (
  secrets: { name: string; state: SecretState }[] | undefined,
) =>
  secrets === undefined
    ? undefined
    : new Map(secrets.map(({ name, state }) => [name, state]));

interface Notice {
  variant: 'success' | 'warning';
  text: string;
}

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
}: {
  client: Client;
  name: string;
  entry: Record<string, unknown>;
  etag: string | undefined;
  invalid: boolean;
  problems: string[];
  warnings: string[];
  notice: Notice | undefined;
  onNotice: (notice: Notice) => void;
}) {
  const queryClient = useQueryClient();
  const secrets = useQuery(secretsQueryOptions(client));
  const states = useMemo(
    () => secretStates(secrets.data?.secrets),
    [secrets.data],
  );
  const split = useMemo(() => splitEntry(entry, { pasted: false }), [entry]);
  const [state, setState] = useState<EditorState | undefined>(() =>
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

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: STATE_KEY }),
      queryClient.invalidateQueries({ queryKey: SECRETS_KEY }),
      queryClient.invalidateQueries({ queryKey: entryKey(name) }),
    ]);

  const save = useMutation({
    mutationFn: async (current: EditorState) => {
      const planned = plan(current);
      if (planned.faults.length > 0) return planned.faults;
      await writeSecrets(client, planned.secrets);
      await replaceEntry(client, name, planned.entry, etag);
      return [];
    },
    onSuccess: async (found) => {
      setFaults(found);
      setMessage(undefined);
      if (found.length === 0) {
        onNotice({ variant: 'success', text: 'Entrée enregistrée.' });
        await refresh();
      }
    },
    onError: async (error) => {
      const refusal: Refusal = refusalOf(error);
      if (refusal.kind === 'changed') {
        onNotice({
          variant: 'warning',
          text: "L'entrée a changé dans le fichier depuis votre lecture : elle est rechargée, vos modifications sont perdues.",
        });
        await refresh();
      } else if (refusal.kind === 'invalid') {
        setFaults(refusal.faults);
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

  const move = useMutation({
    mutationFn: () => client.call(importPlaintextRoute),
    onSuccess: refresh,
    onError: () =>
      setMessage("Le Gateway n'a pas pu déplacer les valeurs dans le Coffre."),
  });

  if (state === undefined || 'error' in split) {
    return (
      <Alert variant="destructive" role="alert">
        {'error' in split ? split.error : ''}
      </Alert>
    );
  }

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(state);
      }}
    >
      {notice !== undefined && (
        <Alert variant={notice.variant} role="status">
          {notice.text}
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
        onMove={() => move.mutate()}
      />
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={save.isPending}>
          Enregistrer
        </Button>
      </div>
    </form>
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
  const [notice, setNotice] = useState<Notice>();
  const invalid = state.data?.servers[name]?.state === 'invalid';
  const ofEntry = (state.data?.problems ?? []).filter(
    ({ carrier }) => carrier.kind === 'entry' && carrier.name === name,
  );
  const messages = (severity: 'error' | 'warning') =>
    ofEntry
      .filter((p) => p.severity === severity)
      .map(({ message }) => message);

  return (
    <>
      {entry.isError && (
        <Alert variant="destructive" role="alert">
          Impossible de lire l'entrée {name}.
        </Alert>
      )}
      {(entry.isPending || (state.isPending && !entry.isError)) && (
        <p className="text-sm text-(color:--muted-foreground)">Chargement…</p>
      )}
      {entry.data !== undefined && state.data !== undefined && (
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
        />
      )}
    </>
  );
}
