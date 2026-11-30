import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ApiError,
  type Client,
  type Fault,
  getServerRoute,
  type PastedEntry,
  parsePaste,
  suggestName,
} from '@umcp/contracts';
import { useMemo, useState } from 'react';
import { ResourceScope, useInitialLoad, useResource } from './action.tsx';
import { BackLink } from './back-link.tsx';
import { Alert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import { Label } from './components/ui/label.tsx';
import { Radio } from './components/ui/radio.tsx';
import { Spinner } from './components/ui/spinner.tsx';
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
import { errorProps } from './field-state.ts';
import { addImportResource, addReadResource } from './resource-keys.ts';
import { secretStates } from './server-page.tsx';
import { Shell } from './shell.tsx';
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

const READ_FAILED = "Impossible de lire l'entrée à remplacer.";

// Reading an entry to replace and the import block each other: an import must
// not start on an ETag still being read. The import alone blocks the fields.
const BLOCKED_BY_IMPORT = [addImportResource];
const BLOCKED_BY_READ = [addReadResource];

const isRefused = (error: unknown) =>
  error instanceof ApiError && error.status === 401;

export function AddPage({
  client,
  onLogout,
  onRefused,
}: {
  client: Client;
  onLogout: () => void;
  onRefused: () => void;
}) {
  const queryClient = useQueryClient();
  const state = useQuery(stateQueryOptions(client));
  const secrets = useQuery(secretsQueryOptions(client));
  // The state drives collision detection and the Secrets list the badges: no
  // parsed entry shows before both have arrived.
  const load = useInitialLoad(state.isPending || secrets.isPending);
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
  const reading = useResource(addReadResource, {
    blockedBy: BLOCKED_BY_IMPORT,
  });
  const importing = useResource(addImportResource, {
    blockedBy: BLOCKED_BY_READ,
  });
  const fields = useResource(addImportResource);

  const refusedOnError = (error: unknown) => {
    if (isRefused(error)) onRefused();
  };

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

  const choose = (item: Item, collision: Collision) => {
    if (collision !== 'replace') {
      change(item.key, (current) => ({
        ...current,
        collision,
        etag: undefined,
        status: 'idle',
        message: undefined,
      }));
      return;
    }
    void reading.run(
      async () => {
        const { headers } = await client.callWithHeaders(getServerRoute, {
          params: { name: item.editor.name },
        });
        return headers.get('etag') ?? undefined;
      },
      {
        label: 'read',
        onSuccess: (etag) => {
          if (etag === undefined) {
            change(item.key, (current) => ({
              ...current,
              status: 'failed',
              message: READ_FAILED,
            }));
            return;
          }
          change(item.key, (current) => ({
            ...current,
            collision: 'replace',
            etag,
            status: 'idle',
            message: undefined,
          }));
        },
        onError: (error) => {
          refusedOnError(error);
          change(item.key, (current) => ({
            ...current,
            status: 'failed',
            message: READ_FAILED,
          }));
        },
      },
    );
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
    if (replacing && item.etag === undefined) {
      return {
        status: 'failed',
        message: READ_FAILED,
      };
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
      if (isRefused(failure)) throw failure;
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

  const importAll = () =>
    void importing.run(
      async () => {
        // The outcomes reach the screen with the unblocking, not one by one.
        const outcomes = new Map<number, Partial<Item>>();
        for (const item of items) {
          if (item.status === 'done') continue;
          outcomes.set(item.key, await send(item));
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: STATE_KEY }),
          queryClient.invalidateQueries({ queryKey: SECRETS_KEY }),
        ]);
        return outcomes;
      },
      {
        label: 'import',
        onSuccess: (outcomes) =>
          setItems((all) =>
            all.map((item) => ({ ...item, ...outcomes.get(item.key) })),
          ),
        onError: refusedOnError,
      },
    );

  const pending = items.filter((item) => item.status !== 'done');

  return (
    <ResourceScope resource={fields}>
      <Shell client={client} onLogout={onLogout}>
        <section aria-labelledby="add-title" className="flex flex-col gap-6">
          <div className="flex flex-col gap-3">
            <BackLink />
            <h2 id="add-title" className="text-xl leading-tight font-semibold">
              Ajouter des serveurs
            </h2>
          </div>
          <div aria-busy={load.busy} className="flex flex-col gap-6">
            <div className="flex flex-col gap-2">
              <Label htmlFor="paste">Bloc mcpServers</Label>
              <Textarea
                id="paste"
                {...errorProps('paste-error', error !== undefined)}
                rows={8}
                spellCheck={false}
                placeholder={
                  '{ "mcpServers": { "nom": { "command": "npx", "args": [] } } }'
                }
                value={text}
                onChange={(e) => read(e.target.value)}
              />
              {error !== undefined && (
                <p
                  id="paste-error"
                  role="alert"
                  className="text-sm text-(color:--destructive)"
                >
                  {error}
                </p>
              )}
            </div>

            {load.spinner && (
              <div className="flex justify-center py-8">
                <Spinner className="size-6" />
              </div>
            )}

            <ul className="flex flex-col gap-6">
              {(load.busy ? [] : items).map((item) => (
                <li
                  key={item.key}
                  aria-label={`Entrée ${item.editor.name}`}
                  className="flex flex-col gap-4 rounded-(--radius-card) border p-4"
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
                    // A choice made during a read would be overwritten by its result.
                    <ResourceScope resource={importing}>
                      <fieldset className="flex flex-col gap-2 text-sm">
                        <legend className="font-medium">
                          Une entrée «{' '}
                          <span className="mono-inline">
                            {item.editor.name}
                          </span>{' '}
                          » existe déjà
                        </legend>
                        <label
                          htmlFor={`collision-${item.key}-replace`}
                          className="flex items-center gap-2"
                        >
                          <Radio
                            id={`collision-${item.key}-replace`}
                            name={`collision-${item.key}`}
                            checked={item.collision === 'replace'}
                            onChange={() => choose(item, 'replace')}
                          />
                          Remplacer l'entrée existante
                        </label>
                        <label
                          htmlFor={`collision-${item.key}-rename`}
                          className="flex items-center gap-2"
                        >
                          <Radio
                            id={`collision-${item.key}-rename`}
                            name={`collision-${item.key}`}
                            checked={item.collision === 'rename'}
                            onChange={() => choose(item, 'rename')}
                          />
                          Renommer l'entrée collée
                          {item.collision === 'rename' && (
                            <Button
                              type="button"
                              variant="link"
                              onClick={() =>
                                change(item.key, (current) => ({
                                  ...current,
                                  editor: {
                                    ...current.editor,
                                    name: suggestName(
                                      `${current.editor.name}-2`,
                                    ),
                                  },
                                }))
                              }
                            >
                              Proposer un nom
                            </Button>
                          )}
                        </label>
                      </fieldset>
                    </ResourceScope>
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

            {!load.busy && items.length > 0 && (
              <ResourceScope resource={importing}>
                <div className="flex items-center gap-3">
                  <Button
                    type="button"
                    working={
                      importing.working('import') || reading.working('read')
                    }
                    disabled={pending.length === 0}
                    onClick={importAll}
                  >
                    Importer
                  </Button>
                </div>
              </ResourceScope>
            )}
          </div>
        </section>
      </Shell>
    </ResourceScope>
  );
}
