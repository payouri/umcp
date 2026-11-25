import type { Update } from '@umcp/contracts';
import { RefreshCw } from 'lucide-react';
import { Button } from './components/ui/button.tsx';

const updateId = ({ registry, package: name }: Update) => `${registry}:${name}`;

function UpdateRow({
  update,
  pending,
  onAccept,
}: {
  update: Update;
  pending: boolean;
  onAccept: (update: Update) => void;
}) {
  const change = `${update.current} → ${update.latest}`;
  return (
    <li className="flex flex-col gap-3 rounded-xl border bg-(color:--card) p-4 text-(color:--card-foreground) md:flex-row md:items-center md:gap-6">
      <div className="flex min-w-0 flex-1 flex-col">
        <h3 className="truncate font-medium">{update.package}</h3>
        <p className="text-sm text-(color:--muted-foreground)">
          Suivie par {update.entries.join(', ')}
        </p>
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={pending}
        aria-label={`Mettre à jour ${update.package} ${change}`}
        onClick={() => onAccept(update)}
      >
        mettre à jour {change}
      </Button>
    </li>
  );
}

/** The newer Versions par défaut, with the button that asks the registries now. */
export function UpdatesPanel({
  updates,
  checking,
  accepting,
  onCheck,
  onAccept,
}: {
  updates: readonly Update[];
  checking: boolean;
  /** The update being accepted, if any. */
  accepting: Update | undefined;
  onCheck: () => void;
  onAccept: (update: Update) => void;
}) {
  return (
    <section aria-labelledby="updates-title" className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        <h2 id="updates-title" className="text-lg font-semibold">
          Mises à jour des Versions par défaut
        </h2>
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          disabled={checking}
          onClick={onCheck}
        >
          <RefreshCw aria-hidden className={checking ? 'animate-spin' : ''} />
          {checking ? 'Vérification…' : 'Vérifier les mises à jour'}
        </Button>
      </div>
      {updates.length === 0 && (
        <p className="text-sm text-(color:--muted-foreground)">
          Aucune mise à jour proposée.
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {updates.map((update) => (
          <UpdateRow
            key={updateId(update)}
            update={update}
            pending={
              accepting !== undefined &&
              updateId(accepting) === updateId(update)
            }
            onAccept={onAccept}
          />
        ))}
      </ul>
    </section>
  );
}
