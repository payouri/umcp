import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ApiError,
  type Client,
  type Problem,
  type State,
  type StateServer,
} from '@umcp/contracts';
import { useId, useState } from 'react';
import { Link } from 'wouter';
import { ResourceScope, useInitialLoad } from './action.tsx';
import { Alert, DismissibleAlert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import { FieldMessage } from './components/ui/field-help.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { Select, SelectItem } from './components/ui/select.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { Switch } from './components/ui/switch.tsx';
import { messageProps } from './field-state.ts';
import { useErrorFocus } from './focus.ts';
import { useTexts } from './i18n/context.tsx';
import { nameFault, nameHelp, SERVER_NAME_RULE } from './name-fault.ts';
import { ProfileProblem } from './profile-page.tsx';
import { failureText, useProfileWrites } from './profile-writes.ts';
import {
  defaultProfileOptions,
  type ProfileNameFault,
  profileNameError,
  profileProblems,
  toolCount,
} from './profiles-model.ts';
import { profilesQueryOptions } from './profiles-state.ts';
import { ToolCountLine } from './tool-count-line.tsx';

/** A Profile on the dashboard: a summary, and the way to its page. */
function ProfileCard({
  name,
  members,
  hide,
  only,
  servers,
  problems,
}: {
  name: string;
  members: string[];
  hide: string[];
  only: Record<string, string[]>;
  servers: Record<string, StateServer>;
  problems: Problem[];
}) {
  const t = useTexts();
  const count = toolCount(members, { hide, only }, servers);
  return (
    <li
      id={`profile-${name}`}
      tabIndex={-1}
      className="flex flex-col gap-3 rounded-(--radius-card) border border-(color:--border) p-4"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-mono text-base font-semibold break-all">{name}</h3>
        <Button asChild variant="outline" size="sm" className="ml-auto">
          <Link
            href={`/profiles/${name}`}
            aria-label={t.profiles.composeProfile(name)}
          >
            {t.profiles.compose}
          </Link>
        </Button>
      </div>
      {members.length === 0 ? (
        <p className="text-sm text-(color:--muted-foreground)">
          {t.profiles.noMember}
        </p>
      ) : (
        <ul className="flex flex-wrap gap-x-3 gap-y-1">
          {members.map((server) => (
            <li key={server} className="mono-inline break-all">
              {server}
            </li>
          ))}
        </ul>
      )}
      <ToolCountLine count={count} />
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
  const t = useTexts();
  const queryClient = useQueryClient();
  const profiles = useQuery(profilesQueryOptions(client));
  const { resource, failure, setFailure, perform } = useProfileWrites(client);
  const load = useInitialLoad(profiles.isPending);
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState<ProfileNameFault>();
  const nameId = useId();
  const { container, focusError } = useErrorFocus<HTMLFormElement>();

  const list = profiles.data?.profiles ?? [];
  const names = list.map(({ name }) => name);
  const current = state.default_profile;
  const loaded = profiles.data !== undefined && !load.busy;

  // A 409 also stands for a Config file in error: the list, read again by then, tells them apart.
  const nameTaken = (error: unknown) => {
    if (!(error instanceof ApiError) || error.status !== 409) return false;
    const reread = queryClient.getQueryData(
      profilesQueryOptions(client).queryKey,
    );
    const refusal = profileNameError(
      draft,
      reread?.profiles.map(({ name }) => name) ?? [],
    );
    if (refusal === undefined) return false;
    setDraftError(refusal);
    focusError();
    return true;
  };

  // A name already taken is said on sending only: once a create has reread the
  // list, the name it just wrote would read as taken.
  const nameError =
    draftError ?? (draft === '' ? undefined : profileNameError(draft, []));
  const nameErrorText =
    nameError === 'invalid'
      ? nameFault(t, draft, SERVER_NAME_RULE)
      : nameError && t.profiles.nameFaults[nameError];

  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // The draft is checked before `run`: once a create has reread the list but
    // not yet cleared the field, the name it just wrote would read as taken.
    if (resource.blocked) return;
    const error = profileNameError(draft, names);
    setDraftError(error);
    if (error !== undefined) {
      focusError();
      return;
    }
    perform(
      'create',
      { kind: 'create', name: draft },
      () => setDraft(''),
      nameTaken,
    );
  };

  return (
    <section
      aria-labelledby="profiles-title"
      aria-busy={load.busy}
      className="flex flex-col gap-4"
    >
      <h2 id="profiles-title" className="text-xl font-semibold">
        {t.profiles.title}
      </h2>

      <ResourceScope resource={resource}>
        {loaded && (
          <>
            <div className="flex flex-col gap-3 rounded-(--radius-card) border border-(color:--border) p-4">
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex min-w-48 flex-1 flex-col gap-2">
                  <Label htmlFor="default-profile">
                    {t.profiles.defaultProfile}
                  </Label>
                  <Select
                    id="default-profile"
                    value={current?.name}
                    placeholder={t.profiles.noDefault}
                    working={resource.working('default-profile')}
                    onValueChange={(name) =>
                      perform('default-profile', {
                        kind: 'default',
                        name,
                        enabled: current?.enabled ?? true,
                      })
                    }
                  >
                    {defaultProfileOptions(names, current?.name).map(
                      (option) => (
                        <SelectItem key={option} value={option}>
                          {option}
                        </SelectItem>
                      ),
                    )}
                  </Select>
                </div>
                <Label className="flex items-center gap-2">
                  <Switch
                    aria-label={t.profiles.defaultEnabledSwitch}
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
                  {t.profiles.defaultEnabled}
                </Label>
              </div>
              <p className="text-sm text-(color:--muted-foreground)">
                {t.profiles.defaultHelp(<code>/mcp</code>)}
              </p>
            </div>

            <form
              ref={container}
              onSubmit={submit}
              noValidate
              className="flex flex-col gap-2 sm:flex-row sm:items-start"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <Label htmlFor={nameId}>{t.profiles.newProfile}</Label>
                <Input
                  id={nameId}
                  value={draft}
                  autoComplete="off"
                  {...messageProps(nameId, nameErrorText)}
                  onChange={(event) => {
                    setDraft(event.currentTarget.value);
                    setDraftError(undefined);
                  }}
                />
                <FieldMessage
                  fieldId={nameId}
                  error={nameErrorText}
                  help={nameHelp(t, SERVER_NAME_RULE)}
                />
              </div>
              <Button
                type="submit"
                working={resource.working('create')}
                className="sm:mt-7"
              >
                {t.profiles.create}
              </Button>
            </form>
          </>
        )}

        {failure !== undefined && (
          <DismissibleAlert
            label={t.profiles.dismissError}
            onDismiss={() => setFailure(undefined)}
          >
            {failureText(failure.error, t)}
          </DismissibleAlert>
        )}
        {profiles.isError && (
          <Alert variant="destructive" role="alert">
            {t.profiles.unreadable}
          </Alert>
        )}
        {load.spinner && (
          <div className="flex justify-center py-8">
            <Spinner className="size-6" />
          </div>
        )}
        {loaded && list.length === 0 && (
          <p className="text-sm text-(color:--muted-foreground)">
            {t.profiles.none}
          </p>
        )}

        {loaded && (
          <ul className="flex flex-col gap-3">
            {list.map((profile) => (
              <ProfileCard
                key={profile.name}
                name={profile.name}
                members={profile.servers}
                hide={profile.hide}
                only={profile.only}
                servers={state.servers}
                problems={profileProblems(state.problems, profile.name)}
              />
            ))}
          </ul>
        )}
      </ResourceScope>
    </section>
  );
}
