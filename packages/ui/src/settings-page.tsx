import { useQuery } from '@tanstack/react-query';
import {
  type Client,
  DEFAULT_GATEWAY_MEMORY_MAX,
  DEFAULT_IDLE_TIMEOUT,
  IDLE_NEVER,
  LogLevelSchema,
  MIN_GATEWAY_MEMORY_MAX,
  type Problem,
  type ProblemCode,
  type Settings,
  SettingsSchema,
} from '@umcp/contracts';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { ResourceScope, useInitialLoad, useResource } from './action.tsx';
import {
  openapiQueryOptions,
  settingsQueryOptions,
  useSetOpenapi,
  useSetSettings,
} from './admin-queries.ts';
import { BrowserSettings } from './browser-settings.tsx';
import { Alert } from './components/ui/alert.tsx';
import { Button } from './components/ui/button.tsx';
import { Checkbox } from './components/ui/checkbox.tsx';
import { FieldError } from './components/ui/field-error.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { Select, SelectItem } from './components/ui/select.tsx';
import { Spinner } from './components/ui/spinner.tsx';
import { CopyButton } from './copy-button.tsx';
import { describeFault } from './fault-text.ts';
import { errorProps } from './field-state.ts';
import { useErrorFocus } from './focus.ts';
import { fr } from './i18n/fr/index.ts';
import { PageTitle } from './page-title.tsx';
import { problemText } from './problem-text.ts';
import { settingsResource } from './resource-keys.ts';
import { Shell } from './shell.tsx';

const OPENAPI_PATH = '/api/openapi.json';
const LOG_LEVEL_DEFAULT = 'info';

/** The Problems that say the memory ceiling in the file is not the one applied. */
const MEMORY_PROBLEMS: ReadonlySet<ProblemCode> = new Set([
  'gateway_memory_max_too_low',
  'gateway_memory_max_ignored',
  'gateway_memory_limit_failed',
]);

type SettingName = 'openapi' | 'idleTimeout' | 'gatewayMemoryMax' | 'logLevel';

const SETTING_LABEL: Record<SettingName, string> = {
  openapi: 'Document OpenAPI',
  idleTimeout: "Délai d'inactivité",
  gatewayMemoryMax: 'Mémoire maximale du Gateway',
  logLevel: 'Niveau de journal',
};

/** What the operator changed and has not saved yet: a field left alone is absent. */
interface Draft {
  openapi?: boolean;
  idleTimeout?: string;
  gatewayMemoryMax?: string;
  logLevel?: string;
}

/**
 * The global settings are one form and one resource: one button saves
 * the fields that differ from the Gateway's value, each through its own write.
 */
function SettingsForm({
  client,
  settings,
  openapi,
  problems,
}: {
  client: Client;
  settings: Settings;
  openapi: boolean;
  /** The Problems of the Gateway's last state, as the banner shows them. */
  problems: readonly Problem[];
}) {
  const setOpenapi = useSetOpenapi(client);
  const setSettings = useSetSettings(client);
  const resource = useResource(settingsResource);
  const [draft, setDraft] = useState<Draft>({});
  const [failure, setFailure] = useState<string>();
  const { container, focusError } = useErrorFocus<HTMLFormElement>();

  const idle = settings.idleTimeout ?? DEFAULT_IDLE_TIMEOUT;
  const memory = settings.gatewayMemoryMax ?? DEFAULT_GATEWAY_MEMORY_MAX;
  const level = settings.logLevel ?? LOG_LEVEL_DEFAULT;
  const shownOpenapi = draft.openapi ?? openapi;
  const shownIdle = draft.idleTimeout ?? idle;
  const shownMemory = draft.gatewayMemoryMax ?? memory;
  const shownLevel = draft.logLevel ?? level;

  const idleParsed = SettingsSchema.shape.idleTimeout.safeParse(
    shownIdle.trim(),
  );
  const idleFault =
    draft.idleTimeout === undefined
      ? undefined
      : idleParsed.error?.issues[0]?.message;
  const idleInvalid = idleFault !== undefined;
  const memoryParsed = SettingsSchema.shape.gatewayMemoryMax.safeParse(
    shownMemory.trim(),
  );
  const memoryInvalid =
    draft.gatewayMemoryMax !== undefined && !memoryParsed.success;
  const memoryProblems = problems.filter(({ code }) =>
    MEMORY_PROBLEMS.has(code),
  );
  const memoryHelp = [
    'gateway-memory-help',
    ...(memoryProblems.length > 0 ? ['gateway-memory-problems'] : []),
  ].join(' ');
  const changed: SettingName[] = [
    ...(shownOpenapi !== openapi ? (['openapi'] as const) : []),
    ...(shownIdle !== idle ? (['idleTimeout'] as const) : []),
    ...(shownMemory !== memory ? (['gatewayMemoryMax'] as const) : []),
    ...(shownLevel !== level ? (['logLevel'] as const) : []),
  ];

  const writeOf = (name: SettingName): (() => Promise<unknown>) => {
    if (name === 'openapi') return () => setOpenapi.mutateAsync(shownOpenapi);
    if (name === 'idleTimeout') {
      const idleTimeout = idleParsed.success ? idleParsed.data : undefined;
      return () => setSettings.mutateAsync({ idleTimeout });
    }
    if (name === 'gatewayMemoryMax') {
      const gatewayMemoryMax = memoryParsed.success
        ? memoryParsed.data
        : undefined;
      return () => setSettings.mutateAsync({ gatewayMemoryMax });
    }
    const logLevel = LogLevelSchema.safeParse(shownLevel);
    return () =>
      setSettings.mutateAsync({
        logLevel: logLevel.success ? logLevel.data : undefined,
      });
  };

  const save = (event: FormEvent) => {
    event.preventDefault();
    if (idleInvalid || memoryInvalid) {
      focusError();
      return;
    }
    if (changed.length === 0) {
      toast('Aucun réglage n’a changé.');
      return;
    }
    const writes = changed.map((name) => ({ name, write: writeOf(name) }));
    void resource.run(
      async () => {
        const failed: SettingName[] = [];
        // One after the other: two writes at once would read the same file.
        for (const { name, write } of writes) {
          try {
            await write();
          } catch {
            failed.push(name);
          }
        }
        return failed;
      },
      {
        label: 'save',
        onStart: () => setFailure(undefined),
        onSuccess: (failed) => {
          // A field that went through is the Gateway's value now: its draft goes.
          setDraft((current) => {
            const rest = { ...current };
            for (const name of changed) {
              if (!failed.includes(name)) delete rest[name];
            }
            return rest;
          });
          if (failed.length === 0) {
            toast.success('Réglages enregistrés.');
            return;
          }
          const names = failed.map((name) => SETTING_LABEL[name]).join(', ');
          setFailure(
            failed.length === 1
              ? `Le réglage « ${names} » n'a pas été enregistré.`
              : `Les réglages « ${names} » n'ont pas été enregistrés.`,
          );
        },
      },
    );
  };

  const url = `${window.location.origin}${OPENAPI_PATH}`;

  return (
    <ResourceScope resource={resource}>
      <form
        ref={container}
        onSubmit={save}
        aria-label="Réglages globaux"
        className="flex flex-col gap-5 rounded-(--radius-card) border bg-(color:--card) p-4"
      >
        <div className="flex flex-col gap-2">
          <Checkbox
            id="openapi"
            label={SETTING_LABEL.openapi}
            aria-describedby="openapi-help"
            checked={shownOpenapi}
            onChange={(event) => {
              const { checked } = event.target;
              setDraft((current) => ({ ...current, openapi: checked }));
            }}
          />
          <p
            id="openapi-help"
            className="text-sm text-(color:--muted-foreground)"
          >
            Le Gateway sert le document de son API d'admin quand le réglage{' '}
            <code>openapi</code> est actif. Il se lit avec un Jeton.
          </p>
          {openapi && (
            <div className="flex flex-wrap items-center gap-2">
              <code
                data-testid="openapi-url"
                className="min-w-0 flex-1 rounded-(--radius) border bg-(color:--background) px-3 py-1.5 mono-inline break-all"
              >
                {url}
              </code>
              <CopyButton
                text={url}
                label="Copier l'URL du document"
                done="URL du document OpenAPI copiée."
              />
            </div>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="idle-timeout">{SETTING_LABEL.idleTimeout}</Label>
          <Input
            id="idle-timeout"
            className="mono-inline"
            value={shownIdle}
            {...errorProps(
              'idle-timeout-error',
              idleInvalid,
              'idle-timeout-help',
            )}
            onChange={(event) => {
              const { value } = event.target;
              setDraft((current) => ({ ...current, idleTimeout: value }));
            }}
          />
          <p
            id="idle-timeout-help"
            className="text-sm text-(color:--muted-foreground)"
          >
            Une durée comme <code>10m</code> ou <code>{IDLE_NEVER}</code> pour
            garder les serveurs lancés. Une entrée qui fixe le sien le garde.
          </p>
          <FieldError id="idle-timeout-error">
            {idleFault === undefined
              ? undefined
              : describeFault(fr, 'idleTimeout', idleFault)}
          </FieldError>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="gateway-memory">
            {SETTING_LABEL.gatewayMemoryMax}
          </Label>
          <Input
            id="gateway-memory"
            className="mono-inline"
            value={shownMemory}
            {...errorProps('gateway-memory-error', memoryInvalid, memoryHelp)}
            onChange={(event) => {
              const { value } = event.target;
              setDraft((current) => ({ ...current, gatewayMemoryMax: value }));
            }}
          />
          <p
            id="gateway-memory-help"
            className="text-sm text-(color:--muted-foreground)"
          >
            Un nombre suivi de M ou G, comme <code>1536M</code> ou{' '}
            <code>2G</code>, {MIN_GATEWAY_MEMORY_MAX} au moins. Les
            installations npm et uv comptent dans ce plafond. S'il est dépassé,
            le Gateway est arrêté puis relancé.
          </p>
          <FieldError id="gateway-memory-error">
            {memoryInvalid ? fr.faults.gatewayMemory : undefined}
          </FieldError>
          {memoryProblems.length > 0 && (
            <ul
              id="gateway-memory-problems"
              className="text-sm break-words text-(color:--warning-foreground)"
            >
              {memoryProblems.map((problem) => (
                <li key={problem.code}>{problemText(fr, problem)}</li>
              ))}
            </ul>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="log-level">{SETTING_LABEL.logLevel}</Label>
          <Select
            id="log-level"
            value={shownLevel}
            onValueChange={(value) => {
              setDraft((current) => ({ ...current, logLevel: value }));
            }}
          >
            {LogLevelSchema.options.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </Select>
        </div>
        {failure !== undefined && (
          <Alert variant="destructive" role="alert">
            {failure}
          </Alert>
        )}
        <div>
          <Button type="submit" working={resource.working('save')}>
            Enregistrer
          </Button>
        </div>
      </form>
    </ResourceScope>
  );
}

/**
 * The global settings. Until the page has loaded, no value shows: a default is
 * never read as loaded. The page's spinner stands for them meanwhile.
 */
export function SettingsPage({
  client,
  onLogout,
}: {
  client: Client;
  onLogout: () => void;
}) {
  const openapi = useQuery(openapiQueryOptions(client));
  const settings = useQuery(settingsQueryOptions(client));
  const load = useInitialLoad(openapi.isPending || settings.isPending);
  // It waits for the first load, so the form does not push it down. After a
  // failure, a new read is pending again and must not take it away.
  const [browserShown, setBrowserShown] = useState(false);
  if (!load.busy && !browserShown) setBrowserShown(true);

  return (
    <Shell client={client} onLogout={onLogout}>
      {({ state }) => (
        <>
          <section
            aria-labelledby="settings-title"
            aria-busy={load.busy}
            className="flex flex-col gap-3"
          >
            <PageTitle id="settings-title" title="Réglages" />
            <p className="text-sm text-(color:--muted-foreground)">
              Les réglages du Gateway. Un seul bouton les enregistre.
            </p>
            {load.spinner && (
              <div className="flex justify-center py-8">
                <Spinner className="size-6" />
              </div>
            )}
            {!load.busy && openapi.isError && (
              <Alert variant="destructive" role="alert">
                Impossible de lire l’état du document OpenAPI.
              </Alert>
            )}
            {!load.busy && settings.isError && (
              <Alert variant="destructive" role="alert">
                Impossible de lire les réglages.
              </Alert>
            )}
            {!load.busy &&
              openapi.data !== undefined &&
              settings.data !== undefined && (
                <SettingsForm
                  client={client}
                  settings={settings.data}
                  openapi={openapi.data}
                  problems={state.data?.problems ?? []}
                />
              )}
          </section>
          {browserShown && <BrowserSettings />}
        </>
      )}
    </Shell>
  );
}
