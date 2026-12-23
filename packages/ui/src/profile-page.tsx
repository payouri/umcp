import { useQuery } from '@tanstack/react-query';
import {
  ApiError,
  type Client,
  type Problem,
  type State,
  type StateServer,
} from '@umcp/contracts';
import { CircleAlert } from 'lucide-react';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { ResourceScope, useInitialLoad } from './action.tsx';
import { BackLink } from './back-link.tsx';
import { Alert, DismissibleAlert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { ConfirmDialog } from './confirm-dialog.tsx';
import { useErrorFocus } from './focus.ts';
import { useTexts } from './i18n/context.tsx';
import { useLeaveGuard } from './leave-guard.tsx';
import { PageTitle } from './page-title.tsx';
import { problemText } from './problem-text.ts';
import {
  ProfileComposition,
  type ProfilePlace,
} from './profile-composition.tsx';
import {
  draftChanges,
  editDraft,
  overLimit,
  type ProfileDraft,
  type ProfileValue,
  putRequest,
  startDraft,
} from './profile-draft.ts';
import { failureText, useProfileWrites } from './profile-writes.ts';
import { ALL_PROFILE, profileProblems, toolCount } from './profiles-model.ts';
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

/** The head of the page: the name, the tools the draft leaves visible, the deletion and the Problems. */
function ProfileHeader({
  name,
  value,
  servers,
  problems,
  onDelete,
}: {
  name: string;
  /** The Profile as the draft has it, or as it is saved when there is no draft. */
  value: ProfileValue;
  servers: Record<string, StateServer>;
  problems: Problem[];
  /** Asks for the deletion: the page confirms it. */
  onDelete: () => void;
}) {
  const t = useTexts();
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <PageTitle title={name} className="font-mono break-all" />
        <ToolCountLine
          count={toolCount(value.servers, value, servers)}
          showMissing={false}
        />
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          onClick={onDelete}
        >
          {t.profiles.delete(name)}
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
  const t = useTexts();
  const stale =
    failure?.error instanceof ApiError && failure.error.status === 412;
  return (
    <StickyBar className="mt-auto -mb-6 flex-col gap-2">
      {failure !== undefined &&
        (stale ? (
          <Alert
            variant="warning"
            role="alert"
            className="flex flex-wrap gap-3"
          >
            <span>{t.profiles.changedElsewhere}</span>
            <Button variant="outline" size="sm" onClick={onReread}>
              {t.profiles.reread}
            </Button>
          </Alert>
        ) : (
          <DismissibleAlert
            label={t.profiles.dismissError}
            onDismiss={onDismiss}
          >
            {failureText(failure.error, t)}
          </DismissibleAlert>
        ))}
      <div className="flex flex-wrap items-center gap-3">
        <p aria-live="polite" className="text-sm font-medium tabular-nums">
          {t.profiles.changes(changes)}
        </p>
        <div className="ml-auto flex gap-2">
          <Button variant="ghost" onClick={onCancel}>
            {t.common.cancel}
          </Button>
          <Button working={working} onClick={onSave}>
            {t.profiles.save}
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
  const t = useTexts();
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
      title={t.profiles.deleteTitle(
        <span className="mono-inline">{name}</span>,
      )}
      description={<p>{t.profiles.deleteDescription}</p>}
      confirmLabel={t.profiles.confirmDelete}
      failureText={(error) => failureText(error, t)}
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
  const t = useTexts();
  const profiles = useQuery(profilesQueryOptions(client));
  const { resource, failure, setFailure, perform } = useProfileWrites(client);
  const load = useInitialLoad(profiles.isPending || stateLoading);
  const profile = profiles.data?.profiles.find((entry) => entry.name === name);
  const { container, focusError } = useErrorFocus<HTMLDivElement>();
  const title = <PageTitle title={name} className="font-mono break-all" />;
  const [draft, setDraft] = useState<ProfileDraft>();
  const [place, setPlace] = useState<ProfilePlace>();
  const changes = draftChanges(draft, state?.servers);
  useLeaveGuard(changes > 0, t.profiles.unsaved);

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
          {t.profiles.stateUnreadable}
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
            {t.profiles.unreadable}
          </Alert>
        )}
        {profiles.data !== undefined && (
          <p>
            {name === ALL_PROFILE
              ? t.profiles.allHasNoPage
              : t.profiles.unknown(name)}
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
      setPlace({ kind: 'instructions' });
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
    <div ref={container} className="flex flex-1 flex-col gap-4">
      <BackLink />
      {failure !== undefined && changes === 0 && (
        <DismissibleAlert
          label={t.profiles.dismissError}
          onDismiss={() => setFailure(undefined)}
        >
          {failureText(failure.error, t)}
        </DismissibleAlert>
      )}
      <ResourceScope resource={resource}>
        <ProfileHeader
          name={name}
          value={value}
          servers={state.servers}
          problems={profileProblems(state.problems, name)}
          onDelete={() => onDelete(profile.etag)}
        />
        <ProfileComposition
          value={value}
          saved={draft?.base.value ?? saved}
          blocked={blocked}
          servers={state.servers}
          place={place}
          onPlace={setPlace}
          onChange={change}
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
