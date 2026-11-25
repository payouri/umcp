import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  type Client,
  type Fault,
  getServerRoute,
  type PastedEntry,
  parsePaste,
  suggestName,
} from '@umcp/contracts';
import { useMemo, useState } from 'react';
import { Alert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import { Label } from './components/ui/label.tsx';
import { Textarea } from './components/ui/textarea.tsx';
import { type EditorState, initialState, plan } from './editor-state.ts';
import {
  createEntry,
  refusalOf,
  replaceEntry,
  SECRETS_KEY,
  secretsQueryOptions,
  writeSecrets,
} from './entry-api.ts';
import { EntryEditor } from './entry-editor.tsx';
import { Page } from './page.tsx';
import { secretStates } from './server-page.tsx';
import { STATE_KEY, stateQueryOptions } from './state-query.ts';

type Collision = 'replace' | 'rename';

interface Item {
  key: number;
  editor: EditorState;
  warnings: string[];
  collision?: Collision;
  /** The fingerprint of the entry to replace, read when the operator chose to replace it. */
  etag?: string;
  faults: Fault[];
  status: 'idle' | 'done' | 'failed';
  message?: string;
}

const itemOf = (entry: PastedEntry, key: number): Item => ({
  key,
  editor: initialState({
    name: entry.name,
    draft: entry.draft,
    rows: entry.env,
    stored: false,
  }),
  warnings: entry.warnings,
  faults: [],
  status: 'idle',
});

export function AddPage({ client }: { client: Client }) {
  const queryClient = useQueryClient();
  const state = useQuery(stateQueryOptions(client));
  const secrets = useQuery(secretsQueryOptions(client));
  const states = useMemo(
    () => secretStates(secrets.data?.secrets),
    [secrets.data],
  );
  const existing = useMemo(
    () => new Set(Object.keys(state.data?.servers ?? {})),
    [state.data],
  );
  const [text, setText] = useState('');
  const [error, setError] = useState<string>();
  const [items, setItems] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);

  const change = (key: number, patch: (item: Item) => Item) =>
    setItems((all) =>
      all.map((item) => (item.key === key ? patch(item) : item)),
    );

  const read = (value: string) => {
    setText(value);
    if (value.trim() === '') {
      setError(undefined);
      setItems([]);
      return;
    }
    const result = parsePaste(value);
    if (!result.ok) {
      setError(result.error);
      setItems([]);
      return;
    }
    setError(undefined);
    setItems(result.entries.map(itemOf));
  };

  const collides = (item: Item) => existing.has(item.editor.name);

  const choose = async (item: Item, collision: Collision) => {
    change(item.key, (current) => ({ ...current, collision, etag: undefined }));
    if (collision !== 'replace') return;
    try {
      const { headers } = await client.callWithHeaders(getServerRoute, {
        params: { name: item.editor.name },
      });
      change(item.key, (current) => ({
        ...current,
        etag: headers.get('etag') ?? undefined,
      }));
    } catch {
      change(item.key, (current) => ({
        ...current,
        status: 'failed',
        message: "Impossible de lire l'entrée à remplacer.",
      }));
    }
  };

  const send = async (item: Item): Promise<Partial<Item>> => {
    const planned = plan(item.editor);
    const name = item.editor.name;
    const replacing = collides(item);
    if (replacing && item.collision === undefined) {
      return {
        status: 'failed',
        message: 'Ce nom existe déjà : choisissez de remplacer ou de renommer.',
      };
    }
    if (replacing && item.collision === 'rename') {
      return {
        status: 'failed',
        faults: [{ path: 'name', message: 'Ce nom existe déjà : changez-le.' }],
      };
    }
    if (planned.faults.length > 0) {
      return { status: 'failed', faults: planned.faults, message: undefined };
    }
    try {
      await writeSecrets(client, planned.secrets);
      if (replacing) {
        await replaceEntry(client, name, planned.entry, item.etag);
      } else {
        await createEntry(client, name, planned.entry);
      }
      return { status: 'done', faults: [], message: undefined };
    } catch (failure) {
      const refusal = refusalOf(failure);
      if (refusal.kind === 'changed') {
        return {
          status: 'failed',
          faults: [],
          message:
            "L'entrée a changé dans le fichier depuis votre choix : rechoisissez « remplacer » pour la relire.",
          collision: undefined,
        };
      }
      if (refusal.kind === 'invalid') {
        return {
          status: 'failed',
          faults: refusal.faults,
          message:
            refusal.faults.length === 0
              ? "Le Gateway a refusé l'entrée."
              : undefined,
        };
      }
      return { status: 'failed', faults: [], message: refusal.message };
    }
  };

  const importAll = async () => {
    setBusy(true);
    for (const item of items) {
      if (item.status === 'done') continue;
      const outcome = await send(item);
      change(item.key, (current) => ({ ...current, ...outcome }));
    }
    setBusy(false);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: STATE_KEY }),
      queryClient.invalidateQueries({ queryKey: SECRETS_KEY }),
    ]);
  };

  const pending = items.filter((item) => item.status !== 'done');

  return (
    <Page client={client} title="Ajouter des serveurs">
      <div className="flex flex-col gap-2">
        <Label htmlFor="paste">Bloc mcpServers</Label>
        <Textarea
          id="paste"
          rows={8}
          spellCheck={false}
          placeholder={
            '{ "mcpServers": { "nom": { "command": "npx", "args": [] } } }'
          }
          value={text}
          onChange={(e) => read(e.target.value)}
        />
        {error !== undefined && (
          <p role="alert" className="text-sm text-(color:--destructive)">
            {error}
          </p>
        )}
      </div>

      <ul className="flex flex-col gap-6">
        {items.map((item) => (
          <li
            key={item.key}
            aria-label={`Entrée ${item.editor.name}`}
            className="flex flex-col gap-4 rounded-xl border p-4"
          >
            {item.warnings.map((warning) => (
              <Alert key={warning} variant="warning">
                {warning}
              </Alert>
            ))}
            {item.status === 'done' && (
              <Alert variant="success" role="status">
                Importée : {item.editor.name}
              </Alert>
            )}
            {item.message !== undefined && (
              <Alert variant="destructive" role="alert">
                {item.message}
              </Alert>
            )}
            {item.status !== 'done' && collides(item) && (
              <fieldset className="flex flex-col gap-2 text-sm">
                <legend className="font-medium">
                  Une entrée « {item.editor.name} » existe déjà
                </legend>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name={`collision-${item.key}`}
                    checked={item.collision === 'replace'}
                    onChange={() => void choose(item, 'replace')}
                  />
                  Remplacer l'entrée existante
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name={`collision-${item.key}`}
                    checked={item.collision === 'rename'}
                    onChange={() => void choose(item, 'rename')}
                  />
                  Renommer l'entrée collée
                  {item.collision === 'rename' && (
                    <button
                      type="button"
                      className="underline"
                      onClick={() =>
                        change(item.key, (current) => ({
                          ...current,
                          editor: {
                            ...current.editor,
                            name: suggestName(`${current.editor.name}-2`),
                          },
                        }))
                      }
                    >
                      Proposer un nom
                    </button>
                  )}
                </label>
              </fieldset>
            )}
            {item.status !== 'done' && (
              <EntryEditor
                state={item.editor}
                onChange={(editor) =>
                  change(item.key, (current) =>
                    editor.name === current.editor.name
                      ? { ...current, editor }
                      : {
                          ...current,
                          editor,
                          collision: undefined,
                          etag: undefined,
                        },
                  )
                }
                faults={item.faults}
                secrets={states}
                nameLocked={false}
              />
            )}
          </li>
        ))}
      </ul>

      {items.length > 0 && (
        <div className="flex items-center gap-3">
          <Button
            type="button"
            disabled={busy || pending.length === 0}
            onClick={() => void importAll()}
          >
            Importer
          </Button>
        </div>
      )}
    </Page>
  );
}
