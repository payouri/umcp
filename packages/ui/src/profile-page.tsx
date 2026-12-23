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
import { useLocation } from 'wouter';
import { ResourceScope, useInitialLoad } from './action.tsx';
import { BackLink } from './back-link.tsx';
import { Alert, DismissibleAlert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import { Checkbox } from './components/ui/checkbox.tsx';
import { FieldError } from './components/ui/field-error.tsx';
import { Label } from './components/ui/label.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { Textarea } from './components/ui/textarea.tsx';
import { ConfirmDialog } from './confirm-dialog.tsx';
import { errorProps } from './field-state.ts';
import { useErrorFocus } from './focus.ts';
import { useTexts } from './i18n/context.tsx';
import { useLeaveGuard } from './leave-guard.tsx';
import { PageTitle } from './page-title.tsx';
import { problemText } from './problem-text.ts';
import {
  draftChanges,
  editDraft,
  overLimit,
  type ProfileDraft,
  type ProfileValue,
  putRequest,
  startDraft,
} from './profile-draft.ts';
import { ProfileToolsPanel } from './profile-tools-panel.tsx';
import { failureText, useProfileWrites } from './profile-writes.ts';
import {
  ALL_PROFILE,
  assembledInstructions,
  memberNote,
  memberTools,
  profileProblems,
  toggleMember,
  toolCount,
} from './profiles-model.ts';
import {
  type ProfileAction,
  profilesQueryOptions,
  useProfileAction,
} from './profiles-state.ts';
import { profilesResource } from './resource-keys.ts';
import { StickyBar } from './sticky-bar.tsx';
import { ToolCountLine } from './tool-count-line.tsx';

export function ProfileProblem({ problem }: { problem: Problem }) {
  const t = useTexts();
  return (
    <li
      className={
        problem.severity === 'error'
          ? 'flex gap-2 text-(color:--destructive)'
          : 'flex gap-2 text-(color:--muted-foreground)'
      }
    >
      <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{problemText(t, problem)}</span>
    </li>
  );
}

/** The instructions editor: the text and the way back to the assembled one only change the draft. */
function InstructionsEditor({
  id,
  text,
  blocked,
  assembled,
  onChange,
}: {
  id: string;
  text: string;
  /** The text is over the limit and is not the one the Profile holds. */
  blocked: boolean;
  assembled: string | undefined;
  onChange: (text: string | undefined) => void;
}) {
  const counterId = useId();
  const errorId = useId();

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>Instructions du Profil</Label>
      <Textarea
        id={id}
        value={text}
        rows={6}
        {...errorProps(errorId, blocked, counterId)}
        placeholder="Vide : Claude Code reçoit le texte assemblé des Serveurs."
        onChange={(event) => onChange(event.currentTarget.value)}
      />
      <p id={counterId} className="text-sm text-(color:--muted-foreground)">
        {text.length} / {INSTRUCTIONS_LIMIT} caractères
      </p>
      <FieldError id={errorId}>
        {blocked
          ? `Raccourcissez les instructions : ${INSTRUCTIONS_LIMIT} caractères au plus.`
          : undefined}
      </FieldError>
      {text === '' && (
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
      {text !== '' && (
        <div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => onChange(undefined)}
          >
            Revenir au texte assemblé
          </Button>
        </div>
      )}
    </div>
  );
}

/** One Profile: its Problems, its tools to hide, its instructions, its deletion and its composition. */
function ProfileBody({
  name,
  value,
  saved,
  blocked,
  servers,
  problems,
  onChange,
  onDelete,
}: {
  name: string;
  /** The Profile as the draft has it, or as it is saved when there is no draft. */
  value: ProfileValue;
  /** The saved Profile, to tell the tools the draft changes. */
  saved: ProfileValue;
  blocked: boolean;
  servers: Record<string, StateServer>;
  problems: Problem[];
  onChange: (change: Partial<ProfileValue>) => void;
  /** Asks for the deletion: the page confirms it. */
  onDelete: () => void;
}) {
  const instructionsId = useId();
  const { servers: members, hide, only, instructions } = value;
  // A member the Config no longer holds stays listed, so it can be unchecked.
  const names = [
    ...Object.keys(servers),
    ...members.filter((member) => servers[member] === undefined),
  ];
  const tools = memberTools(members, servers);
  const assembled = assembledInstructions(members, servers);
  const count = toolCount(members, { hide, only }, servers);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <PageTitle title={name} className="font-mono break-all" />
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={onDelete}
        >
          Supprimer {name}
        </Button>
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
          return (
            <Label key={server} className="flex items-center gap-2 font-normal">
              <Checkbox
                checked={members.includes(server)}
                onChange={(event) =>
                  onChange({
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
        <ToolCountLine count={count} showMissing={false} />
        <ProfileToolsPanel
          tools={tools}
          servers={servers}
          exposure={{ hide, only }}
          saved={saved}
          onChange={onChange}
        />
      </fieldset>

      <InstructionsEditor
        id={instructionsId}
        text={instructions ?? ''}
        blocked={blocked}
        assembled={assembled}
        onChange={(text) => onChange({ instructions: text })}
      />
    </div>
  );
}

/**
 * The sticky bar of a draft: what changed, the way back, and the one save.
 * The errors of the save stay next to it.
 */
function DraftBar({
  changes,
  working,
  failure,
  onCancel,
  onSave,
  onReread,
  onDismiss,
}: {
  changes: number;
  working: boolean;
  failure: { error: unknown } | undefined;
  onCancel: () => void;
  onSave: () => void;
  onReread: () => void;
  onDismiss: () => void;
}) {
  const stale =
    failure?.error instanceof ApiError && failure.error.status === 412;
  return (
    <StickyBar className="flex-col gap-2">
      {failure !== undefined &&
        (stale ? (
          <Alert
            variant="warning"
            role="alert"
            className="flex flex-wrap gap-3"
          >
            <span>
              Le Profil a changé ailleurs depuis que vous l'avez ouvert. Vos
              changements restent ici ; relire le Profil les abandonne.
            </span>
            <Button variant="outline" size="sm" onClick={onReread}>
              Relire le Profil
            </Button>
          </Alert>
        ) : (
          <DismissibleAlert
            label="Fermer l'erreur des Profils"
            onDismiss={onDismiss}
          >
            {failureText(failure.error)}
          </DismissibleAlert>
        ))}
      <div className="flex flex-wrap items-center gap-3">
        <p aria-live="polite" className="text-sm font-medium tabular-nums">
          {changes} {changes > 1 ? 'changements' : 'changement'}
        </p>
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" onClick={onCancel}>
            Annuler
          </Button>
          <Button working={working} onClick={onSave}>
            Enregistrer
          </Button>
        </div>
      </div>
    </StickyBar>
  );
}

/** The deletion, with the confirmation every destructive action goes through. */
function DeleteDialog({
  client,
  name,
  etag,
  onRunning,
  onClose,
}: {
  client: Client;
  name: string;
  /** Of the Profile as it was read last: a refused deletion can be tried again on the new one. */
  etag: string;
  onRunning: (running: boolean) => void;
  onClose: () => void;
}) {
  const [, navigate] = useLocation();
  const write = useProfileAction(client);
  const remove = async () => {
    onRunning(true);
    try {
      await write({ kind: 'delete', name, etag });
    } catch (error) {
      onRunning(false);
      throw error;
    }
  };
  return (
    <ConfirmDialog
      resourceKey={profilesResource}
      title={
        <>
          Supprimer le Profil <span className="mono-inline">{name}</span> ?
        </>
      }
      description={
        <p>
          Les Serveurs qu’il liste restent dans la Config. Le Profil et ses
          instructions seront perdus.
        </p>
      }
      confirmLabel="Confirmer la suppression"
      failureText={failureText}
      task={remove}
      onDone={() => navigate('/')}
      onClose={onClose}
    />
  );
}

/**
 * The page of one Profile, `/profiles/<name>`, and the dialog that deletes it.
 * The dialog outlives the Profile: the list drops it a moment before the
 * deletion ends.
 */
export function ProfilePage(props: {
  client: Client;
  name: string;
  state: State | undefined;
  stateLoading: boolean;
}) {
  const { client, name } = props;
  const profiles = useQuery(profilesQueryOptions(client)).data?.profiles;
  const etag = profiles?.find((entry) => entry.name === name)?.etag;
  const [deleting, setDeleting] = useState<{
    etag: string;
    running: boolean;
  }>();

  return (
    <>
      <ProfileContent
        {...props}
        deleting={deleting?.running === true}
        onDelete={(read) => setDeleting({ etag: read, running: false })}
      />
      {deleting !== undefined && (deleting.running || etag !== undefined) && (
        <DeleteDialog
          client={client}
          name={name}
          etag={etag ?? deleting.etag}
          onRunning={(running) => setDeleting({ ...deleting, running })}
          onClose={() => setDeleting(undefined)}
        />
      )}
    </>
  );
}

/**
 * What the dashboard card of the Profile sums up. Changes pile up in a draft
 * and one save writes them all. An unknown name (deleted elsewhere, a typo)
 * says so and leads back.
 */
function ProfileContent({
  client,
  name,
  state,
  stateLoading,
  deleting,
  onDelete,
}: {
  client: Client;
  name: string;
  state: State | undefined;
  stateLoading: boolean;
  /** The deletion runs: a Profile gone from the list is not « unknown ». */
  deleting: boolean;
  onDelete: (etag: string) => void;
}) {
  const profiles = useQuery(profilesQueryOptions(client));
  const { resource, failure, setFailure, perform } = useProfileWrites(client);
  const load = useInitialLoad(profiles.isPending || stateLoading);
  const profile = profiles.data?.profiles.find((entry) => entry.name === name);
  const { container, focusError } = useErrorFocus<HTMLDivElement>();
  const title = <PageTitle title={name} className="font-mono break-all" />;
  const [draft, setDraft] = useState<ProfileDraft>();
  const changes = draftChanges(draft, state?.servers);
  useLeaveGuard(
    changes > 0,
    'Les changements de ce Profil ne sont pas enregistrés : ils seront perdus.',
  );

  if (load.busy) {
    return (
      <div className="flex flex-col gap-3">
        <BackLink />
        {title}
        <div aria-busy="true" className="flex justify-center py-8">
          {load.spinner && <Spinner className="size-6" />}
        </div>
      </div>
    );
  }

  if (deleting && profile === undefined) return title;

  if (profile !== undefined && state === undefined) {
    return (
      <div className="flex flex-col gap-3">
        <BackLink />
        {title}
        <Alert variant="destructive" role="alert">
          L'état du Gateway ne se lit pas. Nouvel essai dans quelques secondes.
        </Alert>
      </div>
    );
  }

  if (profile === undefined || state === undefined) {
    return (
      <div className="flex flex-col gap-3">
        <BackLink />
        {title}
        {profiles.isError && (
          <Alert variant="destructive" role="alert">
            Les Profils ne se lisent pas. Nouvel essai dans quelques secondes.
          </Alert>
        )}
        {profiles.data !== undefined && (
          <p>
            {name === ALL_PROFILE
              ? 'Le Profil all désigne tous les Serveurs : il n’a pas de page.'
              : `Aucun Profil ne s’appelle ${name}.`}
          </p>
        )}
      </div>
    );
  }

  const saved: ProfileValue = {
    servers: profile.servers,
    hide: profile.hide,
    only: profile.only,
    instructions: profile.instructions,
  };
  const value = draft?.value ?? saved;
  const blocked = draft !== undefined && overLimit(draft);

  const change = (next: Partial<ProfileValue>) => {
    const edited = editDraft(draft ?? startDraft(profile.etag, saved), next);
    setDraft(draftChanges(edited, state.servers) === 0 ? undefined : edited);
  };
  const discard = () => {
    setDraft(undefined);
    setFailure(undefined);
  };
  const save = () => {
    if (draft === undefined) return;
    if (blocked) {
      focusError();
      return;
    }
    const { etag, body } = putRequest(draft);
    perform(
      'save',
      { kind: 'write', name, etag, body } satisfies ProfileAction,
      () => setDraft(undefined),
    );
  };

  return (
    <div ref={container} className="flex flex-col gap-4">
      <BackLink />
      {failure !== undefined && changes === 0 && (
        <DismissibleAlert
          label="Fermer l'erreur des Profils"
          onDismiss={() => setFailure(undefined)}
        >
          {failureText(failure.error)}
        </DismissibleAlert>
      )}
      <ResourceScope resource={resource}>
        <ProfileBody
          name={name}
          value={value}
          saved={draft?.base.value ?? saved}
          blocked={blocked}
          servers={state.servers}
          problems={profileProblems(state.problems, name)}
          onChange={change}
          onDelete={() => onDelete(profile.etag)}
        />
        {changes > 0 && (
          <DraftBar
            changes={changes}
            working={resource.working('save')}
            failure={failure}
            onCancel={discard}
            onSave={save}
            onReread={discard}
            onDismiss={() => setFailure(undefined)}
          />
        )}
      </ResourceScope>
    </div>
  );
}
