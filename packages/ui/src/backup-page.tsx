import {
  ApiError,
  type BackupChoice,
  type BackupInspection,
  type BackupRestored,
  type Client,
} from '@umcp/contracts';
import { type FormEvent, useState } from 'react';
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
import { Shell } from './shell.tsx';

const failureText = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.status === 422
    ? 'Le fichier ne s’ouvre pas : phrase de passe fausse, ou ce n’est pas une sauvegarde de umcp.'
    : error instanceof ApiError && error.status === 503
      ? 'Le Coffre ne s’ouvre pas : la clé maître ne correspond pas à son fichier.'
      : fallback;

function ExportForm({ client }: { client: Client }) {
  const exporting = useExportBackup(client);
  const [passphrase, setPassphrase] = useState('');
  const [again, setAgain] = useState('');
  const [saved, setSaved] = useState<string>();
  const mismatch = again !== '' && again !== passphrase;
  const ready = passphrase !== '' && passphrase === again;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    exporting.mutate(passphrase, {
      onSuccess: ({ file, headers }) => {
        const filename = exportFilename(headers.get('content-disposition'));
        saveFile(file, filename);
        setSaved(filename);
        setPassphrase('');
        setAgain('');
      },
    });
  };

  return (
    <form
      onSubmit={submit}
      aria-label="Export des Secrets"
      className="flex flex-col gap-3 rounded-xl border bg-(color:--card) p-4"
    >
      <h3 className="font-medium">Exporter les Secrets</h3>
      <p className="text-sm text-(color:--muted-foreground)">
        Le fichier .age contient les noms et les valeurs de tous les Secrets,
        chiffrés par la phrase de passe. Il se relit avec age -d, sans le
        Gateway. Sans cette phrase, il ne s’ouvre plus.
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
            aria-invalid={mismatch}
            value={again}
            onChange={(event) => setAgain(event.target.value)}
          />
        </div>
      </div>
      {mismatch && (
        <p role="alert" className="text-sm text-(color:--destructive)">
          Les deux phrases de passe ne sont pas identiques.
        </p>
      )}
      {exporting.isError && (
        <Alert variant="destructive" role="alert">
          {failureText(exporting.error, 'Impossible d’exporter les Secrets.')}
        </Alert>
      )}
      {saved !== undefined && (
        <Alert variant="success" role="status">
          {saved} est téléchargé.
        </Alert>
      )}
      <div>
        <Button type="submit" disabled={!ready || exporting.isPending}>
          Exporter et télécharger
        </Button>
      </div>
    </form>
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
          className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2"
        >
          <span className="min-w-0 truncate font-medium">{name}</span>
          {conflict ? (
            <>
              <Badge variant="warning">Existe déjà</Badge>
              <fieldset className="ml-auto flex gap-3 text-sm">
                <legend className="sr-only">Choix pour {name}</legend>
                {(['keep', 'overwrite'] as const).map((choice) => (
                  <label key={choice} className="flex items-center gap-1">
                    <input
                      type="radio"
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
  const [file, setFile] = useState<File>();
  const [passphrase, setPassphrase] = useState('');
  const [inspection, setInspection] = useState<BackupInspection>();
  const [choices, setChoices] = useState<Record<string, BackupChoice>>({});
  const [restored, setRestored] = useState<BackupRestored>();
  const [readError, setReadError] = useState(false);

  const read = async () => {
    if (file === undefined) return;
    try {
      return toBase64(new Uint8Array(await file.arrayBuffer()));
    } catch {
      setReadError(true);
      return undefined;
    }
  };

  const reset = () => {
    setFile(undefined);
    setPassphrase('');
    setInspection(undefined);
    setChoices({});
  };

  const submitInspect = async (event: FormEvent) => {
    event.preventDefault();
    setReadError(false);
    setRestored(undefined);
    const encoded = await read();
    if (encoded === undefined) return;
    inspect.mutate(
      { file: encoded, passphrase },
      {
        onSuccess: (body) => {
          setInspection(body);
          setChoices({});
        },
      },
    );
  };

  const submitRestore = async () => {
    setReadError(false);
    const encoded = await read();
    if (encoded === undefined) return;
    restore.mutate(
      { file: encoded, passphrase, choices },
      {
        onSuccess: (body) => {
          setRestored(body);
          reset();
        },
      },
    );
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-(color:--card) p-4">
      <h3 className="font-medium">Restaurer des Secrets</h3>
      <p className="text-sm text-(color:--muted-foreground)">
        D’abord le fichier est lu et ses noms s’affichent, sans valeur. Rien
        n’est écrit tant que vous n’avez pas confirmé.
      </p>
      <form
        onSubmit={(event) => void submitInspect(event)}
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
          <Label htmlFor="restore-passphrase">Phrase de passe du fichier</Label>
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
            disabled={
              file === undefined || passphrase === '' || inspect.isPending
            }
          >
            Lire le fichier
          </Button>
        </div>
      </form>
      {readError && (
        <Alert variant="destructive" role="alert">
          Impossible de lire le fichier choisi.
        </Alert>
      )}
      {inspect.isError && (
        <Alert variant="destructive" role="alert">
          {failureText(inspect.error, 'Impossible de lire la sauvegarde.')}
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
          {restore.isError && (
            <Alert variant="destructive" role="alert">
              {failureText(restore.error, 'Impossible de restaurer.')}
            </Alert>
          )}
          <div className="flex gap-2">
            <Button
              disabled={restore.isPending}
              onClick={() => void submitRestore()}
            >
              Restaurer
            </Button>
            <Button variant="ghost" onClick={reset}>
              Annuler
            </Button>
          </div>
        </>
      )}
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
        <h2 id="backup-title" className="text-lg font-semibold">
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
