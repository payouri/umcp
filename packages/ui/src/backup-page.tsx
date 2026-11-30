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
import { Input } from './components/ui/input.tsx';
import { Label } from './components/ui/label.tsx';
import { Radio } from './components/ui/radio.tsx';
import { errorProps } from './field-state.ts';
import {
  backupExportResource,
  backupRestoreResource,
} from './resource-keys.ts';
import { Shell } from './shell.tsx';

const failureText = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.status === 422
    ? 'Le fichier ne s’ouvre pas : phrase de passe fausse, ou ce n’est pas une sauvegarde de umcp.'
    : error instanceof ApiError && error.status === 503
      ? 'Le Coffre ne s’ouvre pas : la clé maître ne correspond pas à son fichier.'
      : fallback;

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
  const mismatch = again !== '' && again !== passphrase;
  const ready = passphrase !== '' && passphrase === again;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    void resource.run(() => exporting.mutateAsync(passphrase), {
      onStart: () => setFailure(undefined),
      onSuccess: ({ file, headers }) => {
        const filename = exportFilename(headers.get('content-disposition'));
        saveFile(file, filename);
        toast.success(`${filename} est téléchargé.`);
        setPassphrase('');
        setAgain('');
      },
      onError: (error) =>
        setFailure(failureText(error, 'Impossible d’exporter les Secrets.')),
    });
  };

  return (
    <ResourceScope resource={resource}>
      <form
        onSubmit={submit}
        aria-label="Export des Secrets"
        className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4"
      >
        <h3 className="font-medium">Exporter les Secrets</h3>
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
              value={passphrase}
              onChange={(event) => setPassphrase(event.target.value)}
            />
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
              onChange={(event) => setAgain(event.target.value)}
            />
          </div>
        </div>
        {mismatch && (
          <p
            id="export-mismatch"
            role="alert"
            className="text-sm text-(color:--destructive)"
          >
            Les deux phrases de passe ne sont pas identiques.
          </p>
        )}
        {failure !== undefined && (
          <Alert variant="destructive" role="alert">
            {failure}
          </Alert>
        )}
        <div>
          <Button type="submit" working disabled={!ready}>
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
  const [passphrase, setPassphrase] = useState('');
  const [inspection, setInspection] = useState<BackupInspection>();
  const [choices, setChoices] = useState<Record<string, BackupChoice>>({});
  const [restored, setRestored] = useState<BackupRestored>();
  const [readFailure, setReadFailure] = useState<string>();
  const [restoreFailure, setRestoreFailure] = useState<string>();

  const reset = () => {
    setFile(undefined);
    setPassphrase('');
    setInspection(undefined);
    setChoices({});
  };

  // Reading the file is part of the action: the button is blocked from the click on.
  const submitInspect = (event: FormEvent) => {
    event.preventDefault();
    if (file === undefined || passphrase === '') return;
    void resource.run(
      async () => {
        const encoded = await encodeFile(file);
        return inspect.mutateAsync({ file: encoded, passphrase });
      },
      {
        label: 'read',
        onStart: () => {
          setReadFailure(undefined);
          setRestored(undefined);
        },
        onSuccess: (body) => {
          setInspection(body);
          setChoices({});
        },
        onError: (error) =>
          setReadFailure(failureOf(error, 'Impossible de lire la sauvegarde.')),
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
        onStart: () => setRestoreFailure(undefined),
        onSuccess: (body) => {
          setRestored(body);
          reset();
        },
        onError: (error) =>
          setRestoreFailure(failureOf(error, 'Impossible de restaurer.')),
      },
    );
  };

  return (
    <div className="flex flex-col gap-3 rounded-(--radius-card) border bg-(color:--card) p-4">
      <h3 className="font-medium">Restaurer des Secrets</h3>
      <p className="text-sm text-(color:--muted-foreground)">
        D’abord le fichier est lu et ses noms s’affichent, sans valeur. Rien
        n’est écrit tant que vous n’avez pas confirmé.
      </p>
      <ResourceScope resource={resource}>
        <form
          onSubmit={submitInspect}
          aria-label="Lecture d'une sauvegarde"
          className="grid gap-3 md:grid-cols-2"
        >
          <div className="flex flex-col gap-2">
            <Label htmlFor="restore-file">Fichier .age</Label>
            <Input
              id="restore-file"
              type="file"
              accept=".age"
              onChange={(event) => {
                setFile(event.target.files?.[0]);
                setInspection(undefined);
              }}
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="restore-passphrase">
              Phrase de passe du fichier
            </Label>
            <Input
              id="restore-passphrase"
              type="password"
              autoComplete="off"
              value={passphrase}
              onChange={(event) => {
                setPassphrase(event.target.value);
                setInspection(undefined);
              }}
            />
          </div>
          <div>
            <Button
              type="submit"
              variant="outline"
              working={resource.working('read')}
              disabled={file === undefined || passphrase === ''}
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
        <Alert variant="success" role="status">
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
        <h2 id="backup-title" className="text-xl font-semibold">
          Sauvegarde
        </h2>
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
