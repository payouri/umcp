import {
  ApiError,
  type BackupChoice,
  type BackupInspection,
  type BackupRestored,
  type Client,
} from '@umcp/contracts';
import { type FormEvent, useState } from 'react';
import { toast } from 'sonner';
import { ResourceScope, useResource } from './action.tsx';
import {
  useExportBackup,
  useInspectBackup,
  useRestoreBackup,
} from './admin-queries.ts';
import { exportFilename, saveFile, toBase64 } from './backup-file.ts';
import { Alert } from './components/ui/alert.tsx';
import { Badge } from './components/ui/badge.tsx';
import { Button } from './components/ui/button.tsx';
import { FieldError } from './components/ui/field-error.tsx';
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { Radio } from './components/ui/radio.tsx';
import { errorProps } from './field-state.ts';
import { useErrorFocus } from './focus.ts';
import { useTexts } from './i18n/context.tsx';
import type { Texts } from './i18n/fr/index.ts';
import { PageTitle } from './page-title.tsx';
import {
  backupExportResource,
  backupRestoreResource,
} from './resource-keys.ts';
import { Shell } from './shell.tsx';

/** Why an action failed: the sentence is read from the catalogue as it shows. */
type Failure = 'vaultClosed' | 'unreadableFile' | 'other';

const failureOf = (error: unknown): Failure => {
  if (error instanceof FileReadError) return 'unreadableFile';
  return error instanceof ApiError && error.status === 503
    ? 'vaultClosed'
    : 'other';
};

const failureText = (t: Texts, failure: Failure, fallback: string) =>
  ({
    vaultClosed: t.common.vaultClosed,
    unreadableFile: t.backup.unreadableFile,
    other: fallback,
  })[failure];

/** The file could not be read: nothing was sent to the Gateway. */
class FileReadError extends Error {}

async function encodeFile(file: File): Promise<string> {
  try {
    return toBase64(new Uint8Array(await file.arrayBuffer()));
  } catch {
    throw new FileReadError();
  }
}

function ExportForm({ client }: { client: Client }) {
  const t = useTexts();
  const exporting = useExportBackup(client);
  const resource = useResource(backupExportResource);
  const [passphrase, setPassphrase] = useState('');
  const [again, setAgain] = useState('');
  const [failure, setFailure] = useState<Failure>();
  // An empty field is not an error until it is sent.
  const [sent, setSent] = useState(false);
  const { container, focusError } = useErrorFocus<HTMLFormElement>();
  const missing = sent && passphrase === '';
  const mismatch = (sent || again !== '') && again !== passphrase;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (passphrase === '' || again !== passphrase) {
      setSent(true);
      focusError();
      return;
    }
    void resource.run(() => exporting.mutateAsync(passphrase), {
      onStart: () => setFailure(undefined),
      onSuccess: ({ file, headers }) => {
        const filename = exportFilename(headers.get('content-disposition'));
        saveFile(file, filename);
        toast.success(t.backup.downloaded(filename));
        setPassphrase('');
        setAgain('');
        setSent(false);
      },
      onError: (error) => setFailure(failureOf(error)),
    });
  };

  return (
    <ResourceScope resource={resource}>
      <form
        ref={container}
        onSubmit={submit}
        aria-label={t.backup.exportForm}
        className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4"
      >
        <h2 className="font-medium">{t.backup.exportTitle}</h2>
        <p className="text-sm text-(color:--muted-foreground)">
          {t.backup.exportHelp(<code>.age</code>, <code>age -d</code>)}
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="export-passphrase">{t.backup.passphrase}</Label>
            <Input
              id="export-passphrase"
              type="password"
              autoComplete="new-password"
              {...errorProps('export-passphrase-error', missing)}
              value={passphrase}
              onChange={(event) => {
                setPassphrase(event.target.value);
                setSent(false);
              }}
            />
            <FieldError id="export-passphrase-error">
              {missing ? t.backup.passphraseMissing : undefined}
            </FieldError>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="export-passphrase-again">
              {t.backup.confirmPassphrase}
            </Label>
            <Input
              id="export-passphrase-again"
              type="password"
              autoComplete="new-password"
              {...errorProps('export-mismatch', mismatch)}
              value={again}
              onChange={(event) => {
                setAgain(event.target.value);
                setSent(false);
              }}
            />
            <FieldError id="export-mismatch">
              {mismatch ? t.backup.mismatch : undefined}
            </FieldError>
          </div>
        </div>
        {failure !== undefined && (
          <Alert variant="destructive" role="alert">
            {failureText(t, failure, t.backup.exportFailed)}
          </Alert>
        )}
        <div>
          <Button type="submit" working>
            {t.backup.exportButton}
          </Button>
        </div>
      </form>
    </ResourceScope>
  );
}

function Inspection({
  inspection,
  choices,
  onChoose,
}: {
  inspection: BackupInspection;
  choices: Record<string, BackupChoice>;
  onChoose: (name: string, choice: BackupChoice) => void;
}) {
  const t = useTexts();
  return (
    <ul aria-label={t.backup.fileSecrets} className="flex flex-col gap-2">
      {inspection.secrets.map(({ name, conflict }) => (
        <li
          key={name}
          className="flex flex-wrap items-center gap-3 rounded-(--radius-card) border px-3 py-2"
        >
          <span className="min-w-0 truncate mono-inline font-medium">
            {name}
          </span>
          {conflict ? (
            <>
              <Badge variant="warning">{t.backup.exists}</Badge>
              <fieldset className="ml-auto flex gap-3 text-sm">
                <legend className="sr-only">{t.backup.choiceFor(name)}</legend>
                {(['keep', 'overwrite'] as const).map((choice) => (
                  <label
                    key={choice}
                    htmlFor={`choice-${name}-${choice}`}
                    className="flex items-center gap-1"
                  >
                    <Radio
                      id={`choice-${name}-${choice}`}
                      name={`choice-${name}`}
                      checked={(choices[name] ?? 'keep') === choice}
                      onChange={() => onChoose(name, choice)}
                    />
                    {t.backup.choices[choice]}
                  </label>
                ))}
              </fieldset>
            </>
          ) : (
            <Badge variant="success">{t.backup.new}</Badge>
          )}
        </li>
      ))}
    </ul>
  );
}

function RestoreForm({ client }: { client: Client }) {
  const t = useTexts();
  const inspect = useInspectBackup(client);
  const restore = useRestoreBackup(client);
  // The read and the restoration share the file, the passphrase and the
  // choices: one resource, so either blocks the whole form.
  const resource = useResource(backupRestoreResource);
  const [file, setFile] = useState<File>();
  // A file input cannot be emptied by its props: a reset mounts a new one.
  const [picker, setPicker] = useState(0);
  const [passphrase, setPassphrase] = useState('');
  const [inspection, setInspection] = useState<BackupInspection>();
  const [choices, setChoices] = useState<Record<string, BackupChoice>>({});
  const [restored, setRestored] = useState<BackupRestored>();
  const [readFailure, setReadFailure] = useState<Failure>();
  const [restoreFailure, setRestoreFailure] = useState<Failure>();
  // An empty field is not an error until it is sent.
  const [fileMissing, setFileMissing] = useState(false);
  /** What sending tells of the passphrase: it is missing, or it does not open the file. */
  const [refusal, setRefusal] = useState<
    'filePassphraseMissing' | 'wrongPassphrase'
  >();
  const { container, focusError } = useErrorFocus<HTMLFormElement>();

  const refuse = (error: unknown, show: (failure: Failure) => void) => {
    if (error instanceof ApiError && error.status === 422) {
      setRefusal('wrongPassphrase');
      focusError();
    } else {
      show(failureOf(error));
    }
  };

  const reset = () => {
    setFile(undefined);
    setPicker((count) => count + 1);
    setPassphrase('');
    setInspection(undefined);
    setChoices({});
  };

  // Reading the file is part of the action: the button is blocked from the click on.
  const submitInspect = (event: FormEvent) => {
    event.preventDefault();
    if (file === undefined || passphrase === '') {
      setFileMissing(file === undefined);
      if (passphrase === '') {
        setRefusal('filePassphraseMissing');
      }
      focusError();
      return;
    }
    void resource.run(
      async () => {
        const encoded = await encodeFile(file);
        return inspect.mutateAsync({ file: encoded, passphrase });
      },
      {
        label: 'read',
        onStart: () => {
          setReadFailure(undefined);
          setRefusal(undefined);
          setRestored(undefined);
        },
        onSuccess: (body) => {
          setInspection(body);
          setChoices({});
        },
        onError: (error) => refuse(error, setReadFailure),
      },
    );
  };

  const submitRestore = () => {
    if (file === undefined) return;
    void resource.run(
      async () => {
        const encoded = await encodeFile(file);
        return restore.mutateAsync({ file: encoded, passphrase, choices });
      },
      {
        label: 'restore',
        onStart: () => {
          setRestoreFailure(undefined);
          setRefusal(undefined);
        },
        onSuccess: (body) => {
          setRestored(body);
          reset();
        },
        onError: (error) => refuse(error, setRestoreFailure),
      },
    );
  };

  return (
    <div className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4">
      <h2 className="font-medium">{t.backup.restoreTitle}</h2>
      <p className="text-sm text-(color:--muted-foreground)">
        {t.backup.restoreHelp}
      </p>
      <ResourceScope resource={resource}>
        <form
          ref={container}
          onSubmit={submitInspect}
          aria-label={t.backup.readForm}
          className="grid gap-3 md:grid-cols-2"
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="restore-file">{t.backup.file}</Label>
            <Input
              key={picker}
              id="restore-file"
              type="file"
              accept=".age"
              {...errorProps('restore-file-error', fileMissing)}
              onChange={(event) => {
                setFile(event.target.files?.[0]);
                setFileMissing(false);
                setInspection(undefined);
              }}
            />
            <FieldError id="restore-file-error">
              {fileMissing ? t.backup.fileMissing : undefined}
            </FieldError>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="restore-passphrase">
              {t.backup.filePassphrase}
            </Label>
            <Input
              id="restore-passphrase"
              type="password"
              autoComplete="off"
              {...errorProps('restore-passphrase-error', refusal !== undefined)}
              value={passphrase}
              onChange={(event) => {
                setPassphrase(event.target.value);
                setRefusal(undefined);
                setInspection(undefined);
              }}
            />
            <FieldError id="restore-passphrase-error">
              {refusal && t.backup[refusal]}
            </FieldError>
          </div>
          <div>
            <Button
              type="submit"
              variant="outline"
              working={resource.working('read')}
            >
              {t.backup.readFile}
            </Button>
          </div>
        </form>
        {readFailure !== undefined && (
          <Alert variant="destructive" role="alert">
            {failureText(t, readFailure, t.backup.readFailed)}
          </Alert>
        )}
        {restoreFailure !== undefined && (
          <Alert variant="destructive" role="alert">
            {failureText(t, restoreFailure, t.backup.restoreFailed)}
          </Alert>
        )}
        {inspection !== undefined && (
          <>
            {inspection.secrets.length === 0 ? (
              <p className="text-sm text-(color:--muted-foreground)">
                {t.backup.emptyFile}
              </p>
            ) : (
              <Inspection
                inspection={inspection}
                choices={choices}
                onChoose={(name, choice) =>
                  setChoices({ ...choices, [name]: choice })
                }
              />
            )}
            <div className="flex gap-2">
              <Button
                working={resource.working('restore')}
                onClick={submitRestore}
              >
                {t.backup.restore}
              </Button>
              <Button variant="ghost" onClick={reset}>
                {t.common.cancel}
              </Button>
            </div>
          </>
        )}
      </ResourceScope>
      {restored !== undefined && (
        <Alert as="output" variant="success">
          {t.backup.restored(restored.written.length, restored.kept.length)}
        </Alert>
      )}
    </div>
  );
}

export function BackupPage({
  client,
  onLogout,
}: {
  client: Client;
  onLogout: () => void;
}) {
  const t = useTexts();
  return (
    <Shell client={client} onLogout={onLogout}>
      <section aria-labelledby="backup-title" className="flex flex-col gap-3">
        <PageTitle id="backup-title" title={t.backup.title} />
        <p className="text-sm text-(color:--muted-foreground)">
          {t.backup.intro}
        </p>
        <ExportForm client={client} />
        <RestoreForm client={client} />
      </section>
    </Shell>
  );
}
