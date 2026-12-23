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
import { PageTitle } from './page-title.tsx';
import {
  backupExportResource,
  backupRestoreResource,
} from './resource-keys.ts';
import { Shell } from './shell.tsx';

const failureText = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.status === 503
    ? 'Le Coffre ne s’ouvre pas : la clé maître ne correspond pas à son fichier.'
    : fallback;

const WRONG_PASSPHRASE =
  'Le fichier ne s’ouvre pas : phrase de passe fausse, ou ce n’est pas une sauvegarde de umcp.';

const READ_FILE_FAILED = 'Impossible de lire le fichier choisi.';

/** The file could not be read: nothing was sent to the Gateway. */
class FileReadError extends Error {}

async function encodeFile(file: File): Promise<string> {
  try {
    return toBase64(new Uint8Array(await file.arrayBuffer()));
  } catch {
    throw new FileReadError();
  }
}

const failureOf = (error: unknown, fallback: string) =>
  error instanceof FileReadError
    ? READ_FILE_FAILED
    : failureText(error, fallback);

function ExportForm({ client }: { client: Client }) {
  const exporting = useExportBackup(client);
  const resource = useResource(backupExportResource);
  const [passphrase, setPassphrase] = useState('');
  const [again, setAgain] = useState('');
  const [failure, setFailure] = useState<string>();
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
        toast.success(`${filename} est téléchargé.`);
        setPassphrase('');
        setAgain('');
        setSent(false);
      },
      onError: (error) =>
        setFailure(failureText(error, 'Impossible d’exporter les Secrets.')),
    });
  };

  return (
    <ResourceScope resource={resource}>
      <form
        ref={container}
        onSubmit={submit}
        aria-label="Export des Secrets"
        className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4"
      >
        <h2 className="font-medium">Exporter les Secrets</h2>
        <p className="text-sm text-(color:--muted-foreground)">
          Le fichier <code>.age</code> contient les noms et les valeurs de tous
          les Secrets, chiffrés par la phrase de passe. Il se relit avec{' '}
          <code>age -d</code>, sans le Gateway. Sans cette phrase, il ne s’ouvre
          plus.
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="export-passphrase">Phrase de passe</Label>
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
              {missing ? 'Choisissez une phrase de passe.' : undefined}
            </FieldError>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="export-passphrase-again">
              Confirmer la phrase de passe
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
              {mismatch
                ? 'Les deux phrases de passe ne sont pas identiques.'
                : undefined}
            </FieldError>
          </div>
        </div>
        {failure !== undefined && (
          <Alert variant="destructive" role="alert">
            {failure}
          </Alert>
        )}
        <div>
          <Button type="submit" working>
            Exporter et télécharger
          </Button>
        </div>
      </form>
    </ResourceScope>
  );
}

const CHOICE_LABELS: Record<BackupChoice, string> = {
  keep: 'Garder',
  overwrite: 'Écraser',
};

function Inspection({
  inspection,
  choices,
  onChoose,
}: {
  inspection: BackupInspection;
  choices: Record<string, BackupChoice>;
  onChoose: (name: string, choice: BackupChoice) => void;
}) {
  return (
    <ul aria-label="Secrets du fichier" className="flex flex-col gap-2">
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
              <Badge variant="warning">Existe déjà</Badge>
              <fieldset className="ml-auto flex gap-3 text-sm">
                <legend className="sr-only">Choix pour {name}</legend>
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
                    {CHOICE_LABELS[choice]}
                  </label>
                ))}
              </fieldset>
            </>
          ) : (
            <Badge variant="success">Nouveau</Badge>
          )}
        </li>
      ))}
    </ul>
  );
}

function RestoreForm({ client }: { client: Client }) {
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
  const [readFailure, setReadFailure] = useState<string>();
  const [restoreFailure, setRestoreFailure] = useState<string>();
  // An empty field is not an error until it is sent.
  const [fileMissing, setFileMissing] = useState(false);
  /** What sending tells of the passphrase: it is missing, or it does not open the file. */
  const [refusal, setRefusal] = useState<string>();
  const { container, focusError } = useErrorFocus<HTMLFormElement>();

  const refuse = (
    error: unknown,
    fallback: string,
    show: (failure: string) => void,
  ) => {
    if (error instanceof ApiError && error.status === 422) {
      setRefusal(WRONG_PASSPHRASE);
      focusError();
    } else {
      show(failureOf(error, fallback));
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
        setRefusal('Saisissez la phrase de passe du fichier.');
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
        onError: (error) =>
          refuse(error, 'Impossible de lire la sauvegarde.', setReadFailure),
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
        onError: (error) =>
          refuse(error, 'Impossible de restaurer.', setRestoreFailure),
      },
    );
  };

  return (
    <div className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4">
      <h2 className="font-medium">Restaurer des Secrets</h2>
      <p className="text-sm text-(color:--muted-foreground)">
        D’abord le fichier est lu et ses noms s’affichent, sans valeur. Rien
        n’est écrit tant que vous n’avez pas confirmé.
      </p>
      <ResourceScope resource={resource}>
        <form
          ref={container}
          onSubmit={submitInspect}
          aria-label="Lecture d'une sauvegarde"
          className="grid gap-3 md:grid-cols-2"
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="restore-file">Fichier .age</Label>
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
              {fileMissing ? 'Choisissez un fichier .age.' : undefined}
            </FieldError>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="restore-passphrase">
              Phrase de passe du fichier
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
            <FieldError id="restore-passphrase-error">{refusal}</FieldError>
          </div>
          <div>
            <Button
              type="submit"
              variant="outline"
              working={resource.working('read')}
            >
              Lire le fichier
            </Button>
          </div>
        </form>
        {readFailure !== undefined && (
          <Alert variant="destructive" role="alert">
            {readFailure}
          </Alert>
        )}
        {restoreFailure !== undefined && (
          <Alert variant="destructive" role="alert">
            {restoreFailure}
          </Alert>
        )}
        {inspection !== undefined && (
          <>
            {inspection.secrets.length === 0 ? (
              <p className="text-sm text-(color:--muted-foreground)">
                Ce fichier ne contient aucun Secret.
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
                Restaurer
              </Button>
              <Button variant="ghost" onClick={reset}>
                Annuler
              </Button>
            </div>
          </>
        )}
      </ResourceScope>
      {restored !== undefined && (
        <Alert as="output" variant="success">
          {restored.written.length} Secret
          {restored.written.length > 1 ? 's' : ''} écrit
          {restored.written.length > 1 ? 's' : ''}, {restored.kept.length} gardé
          {restored.kept.length > 1 ? 's' : ''} tel
          {restored.kept.length > 1 ? 's' : ''} quel
          {restored.kept.length > 1 ? 's' : ''}.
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
  return (
    <Shell client={client} onLogout={onLogout}>
      <section aria-labelledby="backup-title" className="flex flex-col gap-3">
        <PageTitle id="backup-title" title="Sauvegarde" />
        <p className="text-sm text-(color:--muted-foreground)">
          Une valeur ne s’affiche jamais, ni à l’export ni à la restauration. La
          Config se sauvegarde comme n’importe quel fichier.
        </p>
        <ExportForm client={client} />
        <RestoreForm client={client} />
      </section>
    </Shell>
  );
}
