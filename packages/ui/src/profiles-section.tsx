import { useQuery } from '@tanstack/react-query';
import {
  ApiError,
  type Client,
  INSTRUCTIONS_LIMIT,
  type Problem,
  type State,
  type StateServer,
} from '@umcp/contracts';
import { CircleAlert } from 'lucide-react';
import { useId, useState } from 'react';
import { ResourceScope, useInitialLoad, useResource } from './action.tsx';
import { Alert, DismissibleAlert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import { Checkbox } from './components/ui/checkbox.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { Select } from './components/ui/select.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { Switch } from './components/ui/switch.tsx';
import { Textarea } from './components/ui/textarea.tsx';
import { errorProps } from './field-state.ts';
import { problemText } from './problems-banner.tsx';
import {
  assembledInstructions,
  defaultProfileOptions,
  memberNote,
  memberTools,
  profileNameError,
  profileProblems,
  toggleMember,
  unlistedHidden,
} from './profiles-model.ts';
import {
  type ProfileAction,
  type ProfileChange,
  profilesQueryOptions,
  useProfileAction,
} from './profiles-state.ts';
import {
  deleteProfileLabel,
  hideToolLabel,
  memberLabel,
  type ProfileLabel,
  profilesResource,
} from './resource-keys.ts';
import { CONFIG_NOT_RELOADED_TEXT, ConfigNotReloaded } from './state-query.ts';

const PLACEHOLDER = '';

/** What the operator reads after a refused write: a stale list, or a plain failure. */
function failureText(error: unknown): string {
  if (error instanceof ConfigNotReloaded) return CONFIG_NOT_RELOADED_TEXT;
  if (error instanceof ApiError && error.status === 412) {
    return 'Le Profil a changé entre-temps : la liste est relue.';
  }
  if (error instanceof ApiError && error.status === 409) {
    return 'Un Profil porte déjà ce nom, ou le fichier de Config est en erreur.';
  }
  return "L'écriture a échoué. La liste est relue.";
}

function ProfileProblem({ problem }: { problem: Problem }) {
  return (
    <li
      className={
        problem.severity === 'error'
          ? 'flex gap-2 text-(color:--destructive)'
          : 'flex gap-2 text-(color:--muted-foreground)'
      }
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{problemText(problem)}</span>
    </li>
  );
}

/** The instructions editor: a fresh one per saved text, so it never keeps a stale draft. */
function InstructionsEditor({
  id,
  instructions,
  assembled,
  working,
  onSave,
  onReset,
}: {
  id: string;
  instructions: string | undefined;
  assembled: string | undefined;
  working: (label: ProfileLabel) => boolean;
  onSave: (text: string | undefined) => void;
  onReset: () => void;
}) {
  const saved = instructions ?? '';
  const [draft, setDraft] = useState(saved);
  const counterId = useId();
  const over = draft.length > INSTRUCTIONS_LIMIT;
  const dirty = draft !== saved;

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>Instructions du Profil</Label>
      <Textarea
        id={id}
        value={draft}
        rows={6}
        {...errorProps(counterId, over, counterId)}
        placeholder="Vide : Claude Code reçoit le texte assemblé des Serveurs."
        onChange={(event) => setDraft(event.currentTarget.value)}
      />
      <p
        id={counterId}
        className={
          over
            ? 'text-sm text-(color:--destructive)'
            : 'text-sm text-(color:--muted-foreground)'
        }
      >
        {draft.length} / {INSTRUCTIONS_LIMIT} caractères
      </p>
      {draft === '' && (
        <div className="flex flex-col gap-1 text-sm">
          <span className="text-(color:--muted-foreground)">
            Texte assemblé, reçu tant que le champ est vide :
          </span>
          {assembled === undefined ? (
            <p className="text-(color:--muted-foreground)">
              Aucun Serveur du Profil ne donne d'instructions.
            </p>
          ) : (
            <pre className="max-h-64 overflow-auto rounded-(--radius) border bg-(color:--background) p-3 mono-inline leading-normal break-words whitespace-pre-wrap">
              {assembled}
            </pre>
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!dirty || over}
          working={working('instructions')}
          onClick={() => onSave(draft === '' ? undefined : draft)}
        >
          Enregistrer les instructions
        </Button>
        {instructions !== undefined && (
          <Button
            variant="outline"
            size="sm"
            working={working('instructions-reset')}
            onClick={onReset}
          >
            Revenir au texte assemblé
          </Button>
        )}
      </div>
    </div>
  );
}

/** One Profile: its Problems, its tools to hide, its instructions, its deletion and its composition. */
function ProfileRow({
  name,
  etag,
  members,
  hide,
  instructions,
  servers,
  problems,
  working,
  onAction,
}: {
  name: string;
  etag: string;
  members: string[];
  hide: string[];
  instructions: string | undefined;
  servers: Record<string, StateServer>;
  problems: Problem[];
  working: (label: ProfileLabel) => boolean;
  onAction: (label: ProfileLabel, action: ProfileAction) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const instructionsId = useId();
  // A member the Config no longer holds stays listed, so it can be unchecked.
  const names = [
    ...Object.keys(servers),
    ...members.filter((member) => servers[member] === undefined),
  ];
  const deleteLabel = deleteProfileLabel(name);
  const tools = memberTools(members, servers);
  const unlisted = unlistedHidden(hide, tools);
  const assembled = assembledInstructions(members, servers);

  // Every write sends the whole Profile: the Config keeps no field the UI omits.
  const write = (label: ProfileLabel, change: ProfileChange) =>
    onAction(label, {
      kind: 'write',
      name,
      etag,
      servers: members,
      hide,
      instructions,
      ...change,
    });

  const toggleTool = (exposed: string, visible: boolean) =>
    write(hideToolLabel(name, exposed), {
      hide: visible
        ? hide.filter((entry) => entry !== exposed)
        : [...hide, exposed],
    });

  return (
    <li
      id={`profile-${name}`}
      tabIndex={-1}
      className="flex flex-col gap-3 rounded-(--radius-card) border border-(color:--border) p-4"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-mono text-base font-semibold break-all">{name}</h3>
        <div className="ml-auto flex gap-2">
          {confirming ? (
            <>
              <Button
                variant="destructive"
                size="sm"
                working={working(deleteLabel)}
                onClick={() =>
                  onAction(deleteLabel, { kind: 'delete', name, etag })
                }
              >
                Confirmer la suppression
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setConfirming(false)}
              >
                Annuler
              </Button>
            </>
          ) : (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setConfirming(true)}
            >
              Supprimer {name}
            </Button>
          )}
        </div>
      </div>

      {problems.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {problems.map((problem) => (
            <ProfileProblem
              key={`${problem.code}-${problem.message}`}
              problem={problem}
            />
          ))}
        </ul>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm text-(color:--muted-foreground)">
          Serveurs du Profil
        </legend>
        {names.length === 0 && (
          <p className="text-sm text-(color:--muted-foreground)">
            Aucun serveur dans la Config.
          </p>
        )}
        {names.map((server) => {
          const note = memberNote(servers[server]?.state);
          const absent = servers[server] === undefined;
          const label = memberLabel(name, server);
          return (
            <Label key={server} className="flex items-center gap-2 font-normal">
              <Checkbox
                checked={members.includes(server)}
                working={working(label)}
                onChange={(event) =>
                  write(label, {
                    servers: toggleMember(
                      members,
                      server,
                      event.currentTarget.checked,
                    ),
                  })
                }
              />
              <span className="break-all">{server}</span>
              {note !== undefined && (
                <span className="text-xs text-(color:--muted-foreground)">
                  {note}
                </span>
              )}
              {absent && (
                <span className="text-xs text-(color:--muted-foreground)">
                  absent de la Config
                </span>
              )}
            </Label>
          );
        })}
      </fieldset>

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-sm text-(color:--muted-foreground)">
          Tools du Profil
        </legend>
        {tools.length === 0 && (
          <p className="text-sm text-(color:--muted-foreground)">
            Aucun serveur dans le Profil.
          </p>
        )}
        {tools.map(({ server, tools: entries }) => (
          <div key={server} className="flex flex-col gap-1">
            <h4 className="mono-inline font-medium break-all">{server}</h4>
            {entries === undefined ? (
              <p className="text-sm text-(color:--muted-foreground)">
                Pas encore d'Instantané : la Découverte n'a pas abouti.
              </p>
            ) : entries.length === 0 ? (
              <p className="text-sm text-(color:--muted-foreground)">
                Aucun tool dans l'Instantané.
              </p>
            ) : (
              <ul className="flex flex-col gap-1">
                {entries.map(({ tool, exposed }) => (
                  <li key={exposed}>
                    <Label className="flex items-center gap-2 font-normal">
                      <Switch
                        checked={!hide.includes(exposed)}
                        working={working(hideToolLabel(name, exposed))}
                        onCheckedChange={(visible) =>
                          toggleTool(exposed, visible)
                        }
                      />
                      <span className="mono-inline break-all">{exposed}</span>
                      {exposed !== tool && (
                        <span className="text-xs text-(color:--muted-foreground)">
                          {tool}
                        </span>
                      )}
                      <span className="text-xs text-(color:--muted-foreground)">
                        {hide.includes(exposed) ? 'masqué' : 'visible'}
                      </span>
                    </Label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {unlisted.length > 0 && (
          <div className="flex flex-col gap-1">
            <h4 className="text-sm font-medium">Masqués sans tool listé</h4>
            <p className="text-sm text-(color:--muted-foreground)">
              Aucun Instantané d'un Serveur du Profil ne liste ces noms.
            </p>
            <ul className="flex flex-col gap-1">
              {unlisted.map((exposed) => (
                <li key={exposed} className="flex items-center gap-2">
                  <span className="mono-inline break-all">{exposed}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Retirer ${exposed} du masque`}
                    working={working(hideToolLabel(name, exposed))}
                    onClick={() => toggleTool(exposed, true)}
                  >
                    Retirer du masque
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </fieldset>

      <InstructionsEditor
        key={instructions ?? ''}
        id={instructionsId}
        instructions={instructions}
        assembled={assembled}
        working={working}
        onSave={(text) => write('instructions', { instructions: text })}
        onReset={() => write('instructions-reset', { instructions: undefined })}
      />
    </li>
  );
}

/**
 * The Profiles, one resource: every write goes through the same Config
 * version, so one action blocks the whole section (spec section 11.6).
 */
export function ProfilesSection({
  client,
  state,
}: {
  client: Client;
  state: State;
}) {
  const profiles = useQuery(profilesQueryOptions(client));
  const write = useProfileAction(client);
  const resource = useResource(profilesResource);
  const load = useInitialLoad(profiles.isPending);
  const [failure, setFailure] = useState<{ error: unknown }>();
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState<string>();
  const nameId = useId();
  const errorId = useId();

  const list = profiles.data?.profiles ?? [];
  const names = list.map(({ name }) => name);
  const current = state.default_profile;
  const loaded = profiles.data !== undefined && !load.busy;

  const perform = (
    label: ProfileLabel,
    action: ProfileAction,
    done?: () => void,
  ) => {
    void resource.run(() => write(action), {
      label,
      onStart: () => setFailure(undefined),
      onSuccess: () => done?.(),
      onError: (error) => setFailure({ error }),
    });
  };

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // The draft is checked before `run`: once a create has reread the list but
    // not yet cleared the field, the name it just wrote would read as taken.
    if (resource.blocked) return;
    const error = profileNameError(draft, names);
    setDraftError(error);
    if (error !== undefined) return;
    perform('create', { kind: 'create', name: draft }, () => setDraft(''));
  };

  return (
    <section
      aria-labelledby="profiles-title"
      aria-busy={load.busy}
      className="flex flex-col gap-4"
    >
      <h2 id="profiles-title" className="text-xl font-semibold">
        Profils
      </h2>

      <ResourceScope resource={resource}>
        {loaded && (
          <>
            <div className="flex flex-col gap-3 rounded-(--radius-card) border border-(color:--border) p-4">
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex min-w-48 flex-1 flex-col gap-2">
                  <Label htmlFor="default-profile">Profil par défaut</Label>
                  <Select
                    id="default-profile"
                    value={current?.name ?? PLACEHOLDER}
                    working={resource.working('default-profile')}
                    onChange={(event) =>
                      perform('default-profile', {
                        kind: 'default',
                        name: event.currentTarget.value,
                        enabled: current?.enabled ?? true,
                      })
                    }
                  >
                    {current === undefined && (
                      <option value={PLACEHOLDER} disabled>
                        Aucun
                      </option>
                    )}
                    {defaultProfileOptions(names, current?.name).map(
                      (option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ),
                    )}
                  </Select>
                </div>
                <Label className="flex items-center gap-2">
                  <Switch
                    aria-label="Profil par défaut actif"
                    disabled={current === undefined}
                    checked={current?.enabled ?? false}
                    working={resource.working('default-enabled')}
                    onCheckedChange={(enabled) =>
                      perform('default-enabled', {
                        kind: 'default',
                        name: current?.name ?? '',
                        enabled,
                      })
                    }
                  />
                  Actif
                </Label>
              </div>
              <p className="text-sm text-(color:--muted-foreground)">
                Quand il est actif, <code>/mcp</code> sert ce Profil. Sinon,
                tous les Serveurs.
              </p>
            </div>

            <form
              onSubmit={submit}
              noValidate
              className="flex flex-col gap-2 sm:flex-row sm:items-start"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <Label htmlFor={nameId}>Nouveau Profil</Label>
                <Input
                  id={nameId}
                  value={draft}
                  autoComplete="off"
                  {...errorProps(errorId, draftError !== undefined)}
                  onChange={(event) => {
                    setDraft(event.currentTarget.value);
                    setDraftError(undefined);
                  }}
                />
                {draftError !== undefined && (
                  <p
                    id={errorId}
                    className="text-sm text-(color:--destructive)"
                  >
                    {draftError}
                  </p>
                )}
              </div>
              <Button
                type="submit"
                disabled={draft.length === 0}
                working={resource.working('create')}
                className="sm:mt-7"
              >
                Créer le Profil
              </Button>
            </form>
          </>
        )}

        {failure !== undefined && (
          <DismissibleAlert
            label="Fermer l'erreur des Profils"
            onDismiss={() => setFailure(undefined)}
          >
            {failureText(failure.error)}
          </DismissibleAlert>
        )}
        {profiles.isError && (
          <Alert variant="destructive" role="alert">
            Les Profils ne se lisent pas. Nouvel essai dans quelques secondes.
          </Alert>
        )}
        {load.spinner && (
          <div className="flex justify-center py-8">
            <Spinner className="size-6" />
          </div>
        )}
        {loaded && list.length === 0 && (
          <p className="text-sm text-(color:--muted-foreground)">
            Aucun Profil dans la Config.
          </p>
        )}

        {loaded && (
          <ul className="flex flex-col gap-3">
            {list.map((profile) => (
              <ProfileRow
                key={profile.name}
                name={profile.name}
                etag={profile.etag}
                members={profile.servers}
                hide={profile.hide}
                instructions={profile.instructions}
                servers={state.servers}
                problems={profileProblems(state.problems, profile.name)}
                working={resource.working}
                onAction={perform}
              />
            ))}
          </ul>
        )}
      </ResourceScope>
    </section>
  );
}
