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
import { Plus, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { ResourceScope, useInitialLoad, useResource } from './action.tsx';
import { BackLink } from './back-link.tsx';
import { Alert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import { FieldError } from './components/ui/field-error.tsx';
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
import { useErrorFocus } from './focus.ts';
import { PageTitle } from './page-title.tsx';
import { addImportResource, addReadResource } from './resource-keys.ts';
import { secretStates } from './server-page.tsx';
import { Shell } from './shell.tsx';
import { STATE_KEY, stateQueryOptions } from './state-query.ts';
import { StickyBar } from './sticky-bar.tsx';

type Collision = 'replace' | 'rename';

interface Item {
  key: number;
  editor: EditorState;
  warnings: string[];
  collision?: Collision;
  /** The fingerprint of the entry to replace, read when the operator chose to replace it. */
  etag?: string;
  faults: Fault[];
  /** The import was asked before the operator chose to replace or to rename. */
  choiceMissing?: boolean;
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

/** The card of the form filled in by hand: nothing to start from. */
const blankItem = (key: number): Item =>
  itemOf({ name: '', draft: {}, env: [], warnings: [] }, key);

/** The faults of an entry whose name cannot be used: every field in error is marked. */
const withNameFault = (faults: readonly Fault[], message: string): Fault[] => [
  { path: 'name', message },
  ...faults.filter(({ path }) => path !== 'name'),
];

const countOf = (count: number, one: string, many: string) =>
  `${count} ${count === 1 ? one : many}`;

// The box under the cursor goes away once read, and comes back on demand: the
// focus follows what replaces it instead of falling back to the page.
const focusOnMount = (element: HTMLElement | null) => element?.focus();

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
  // The names of the block read last: once a block is read, the box is emptied
  // and this is all that stays of it, so no value lingers on screen.
  const [lastRead, setLastRead] = useState<string[]>();
  const [pasting, setPasting] = useState(true);
  const paste = useRef<HTMLTextAreaElement>(null);
  const { container, focusError } = useErrorFocus<HTMLUListElement>();
  // A card's key never repeats, whatever its origin: a block pasted later or a
  // blank card must not take the key of a card still on screen.
  const nextKey = useRef(0);
  const newKey = () => {
    nextKey.current += 1;
    return nextKey.current;
  };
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
    if (value.trim() === '') {
      setText(value);
      setError(undefined);
      return;
    }
    const result = parsePaste(value);
    if (!result.ok) {
      setText(value);
      setError(result.error);
      return;
    }
    setText('');
    setError(undefined);
    setLastRead(result.entries.map((entry) => entry.name));
    setPasting(false);
    setItems((all) => [
      ...all,
      ...result.entries.map((entry) => itemOf(entry, newKey())),
    ]);
  };

  const addBlank = () => setItems((all) => [...all, blankItem(newKey())]);

  const remove = (key: number) =>
    setItems((all) => all.filter((item) => item.key !== key));

  const collides = (item: Item) => existing.has(item.editor.name);

  // Two cards of the list can carry the same name: the lower one is the one
  // that collides, as with the Config. An imported card is in the Config now.
  const duplicates = (item: Item) =>
    item.editor.name !== '' &&
    items
      .slice(0, items.indexOf(item))
      .some(
        (other) =>
          other.status !== 'done' && other.editor.name === item.editor.name,
      );

  const choose = (item: Item, collision: Collision) => {
    if (collision !== 'replace') {
      change(item.key, (current) => ({
        ...current,
        collision,
        choiceMissing: false,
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
            choiceMissing: false,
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
    if (duplicates(item)) {
      return {
        status: 'failed',
        faults: withNameFault(
          planned.faults,
          'Une autre entrée de la liste porte ce nom : changez-le.',
        ),
        message: undefined,
      };
    }
    if (replacing && item.collision === undefined) {
      return {
        status: 'failed',
        choiceMissing: true,
        faults: planned.faults,
        message: undefined,
      };
    }
    if (replacing && item.collision === 'rename') {
      return {
        status: 'failed',
        faults: withNameFault(
          planned.faults,
          'Ce nom existe déjà : changez-le.',
        ),
        message: undefined,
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
        onSuccess: (outcomes) => {
          setItems((all) =>
            all.map((item) => ({ ...item, ...outcomes.get(item.key) })),
          );
          focusError();
        },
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
            <PageTitle
              id="add-title"
              title="Ajouter des serveurs"
              field={paste}
            />
          </div>
          <div aria-busy={load.busy} className="flex flex-col gap-6">
            {pasting || lastRead === undefined ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor="paste">Bloc mcpServers</Label>
                <Textarea
                  ref={lastRead === undefined ? paste : focusOnMount}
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
                <FieldError id="paste-error">{error}</FieldError>
              </div>
            ) : (
              <p
                ref={focusOnMount}
                tabIndex={-1}
                className="text-sm outline-none"
              >
                {countOf(lastRead.length, 'entrée lue', 'entrées lues')} :{' '}
                <span className="mono-inline">{lastRead.join(', ')}</span>
              </p>
            )}

            <div className="flex flex-wrap items-center gap-3">
              {!pasting && lastRead !== undefined && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setPasting(true)}
                >
                  Coller un autre bloc
                </Button>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={addBlank}
              >
                <Plus aria-hidden />
                Remplir un formulaire
              </Button>
            </div>

            {load.spinner && (
              <div className="flex justify-center py-8">
                <Spinner className="size-6" />
              </div>
            )}

            <ul ref={container} className="flex flex-col gap-6">
              {(load.busy ? [] : items).map((item) => (
                <li
                  key={item.key}
                  aria-label={`Entrée ${item.editor.name || 'sans nom'}`}
                  className="flex flex-col gap-4 rounded-(--radius-card) border p-4"
                >
                  {item.status !== 'done' && (
                    <div className="-mt-1 flex justify-end">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-(color:--muted-foreground)"
                        onClick={() => remove(item.key)}
                      >
                        <X aria-hidden />
                        Retirer
                        <span className="sr-only"> {item.editor.name}</span>
                      </Button>
                    </div>
                  )}
                  {item.warnings.map((warning) => (
                    <Alert key={warning} variant="warning">
                      {warning}
                    </Alert>
                  ))}
                  {item.status === 'done' && (
                    <Alert as="output" variant="success">
                      Importée : {item.editor.name}
                    </Alert>
                  )}
                  {item.message !== undefined && (
                    <Alert variant="destructive" role="alert">
                      {item.message}
                    </Alert>
                  )}
                  {item.status !== 'done' && duplicates(item) && (
                    <Alert variant="warning">
                      Une autre entrée de la liste porte déjà le nom «{' '}
                      <span className="mono-inline">{item.editor.name}</span> ».
                      Renommez celle-ci pour l'importer.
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
                            {...errorProps(
                              `collision-${item.key}-error`,
                              item.choiceMissing === true,
                            )}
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
                            {...errorProps(
                              `collision-${item.key}-error`,
                              item.choiceMissing === true,
                            )}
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
                        <FieldError id={`collision-${item.key}-error`}>
                          {item.choiceMissing === true
                            ? 'Choisissez de remplacer ou de renommer.'
                            : undefined}
                        </FieldError>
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
                                choiceMissing: false,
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

            {!load.busy && pending.length > 0 && (
              <ResourceScope resource={importing}>
                <StickyBar className="items-center justify-between gap-3">
                  <p className="text-sm">
                    {countOf(
                      pending.length,
                      'entrée à importer',
                      'entrées à importer',
                    )}
                  </p>
                  <Button
                    type="button"
                    working={
                      importing.working('import') || reading.working('read')
                    }
                    onClick={importAll}
                  >
                    Importer
                  </Button>
                </StickyBar>
              </ResourceScope>
            )}
          </div>
        </section>
      </Shell>
    </ResourceScope>
  );
}
