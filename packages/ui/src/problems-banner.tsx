import type { Problem, ProblemCode } from '@umcp/contracts';
import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'wouter';
import { Alert } from './components/ui/alert.tsx';
import { useGuardedLink } from './leave-guard.tsx';
import { cn } from './lib/utils.ts';

const plural = (count: number, one: string, many: string) =>
  `${count} ${count > 1 ? many : one}`;

/** Who carries a Problem, as the operator reads it. */
export function carrierLabel({ carrier }: Problem): string {
  switch (carrier.kind) {
    case 'config':
      return 'Config';
    case 'gateway':
      return 'Gateway';
    case 'entry':
      return carrier.name ?? 'Entrée';
    case 'profile':
      return `Profil ${carrier.name ?? ''}`.trim();
    case 'secret':
      return `Secret ${carrier.name ?? ''}`.trim();
  }
}

/** The codes whose French text does not depend on the message. */
const FIXED_TEXT: Partial<Record<ProblemCode, string>> = {
  launched_with_wrapper:
    'la commande est lancée telle quelle, avec son wrapper, car ses options ne sont pas reconnues',
  memory_max_ignored: 'memoryMax est ignoré en mode groupe de processus',
  secret_too_short:
    'ce Secret est très court : il est masqué, mais une valeur courte peut apparaître par hasard dans un journal, le masquage n’est donc pas fiable',
  payloads_logged:
    'les arguments et les résultats de chaque appel de tool sont écrits dans le journal (--log-payloads), masqués et coupés à 4 Kio',
};

/** The codes whose message quotes the Config or the server: a French lead, then the quote. */
const LEAD: Partial<Record<ProblemCode, string>> = {
  config_unreadable: 'fichier de Config illisible',
  entry_invalid: 'entrée invalide',
  entry_failed: 'le serveur est en échec',
  setting_discarded: 'réglage écarté',
  profile_discarded: 'Profil écarté',
  default_versions_discarded: 'ligne de defaultVersions écartée',
  default_profile_discarded: 'defaultProfile écarté',
};

/**
 * The Gateway writes `message` in English and sends no structured field, so
 * the names a text needs are read back from the message it builds.
 */
const DETAILED: Partial<
  Record<ProblemCode, ReadonlyArray<[RegExp, (match: string[]) => string]>>
> = {
  docker_memory_replaced: [
    [
      /^(.*) is ignored: memoryMax (.*) is passed/,
      ([, written = '', max = '']) =>
        `${written} est ignoré : memoryMax ${max} est passé à docker en -m à la place`,
    ],
    [
      /^(.*) and (.*) are ignored: memoryMax (.*) is passed/,
      ([, first = '', second = '', max = '']) =>
        `${first} et ${second} sont ignorés : memoryMax ${max} est passé à docker en -m à la place`,
    ],
  ],
  docker_name_replaced: [
    [
      /^--name (.*) is replaced by (.*), so that stopping/,
      ([, written = '', name = '']) =>
        `--name ${written} est remplacé par ${name}, pour que l’arrêt et le nettoyage retrouvent le conteneur`,
    ],
  ],
  config_missing: [
    [
      /^the Secret or variable (.*) is absent or empty/,
      ([, names = '']) =>
        `${names.includes(',') ? 'les Secrets ou variables' : 'le Secret ou la variable'} ${names} ${names.includes(',') ? 'sont absents ou vides' : 'est absent ou vide'} : le serveur n’est pas lancé`,
    ],
  ],
  discovery_failed: [
    [
      /^Discovery failed, no tool exposed: ([\s\S]*)$/,
      ([, cause = '']) => `découverte en échec, aucun tool exposé : ${cause}`,
    ],
    [/^the server exposes no tool$/, () => 'le serveur n’expose aucun tool'],
  ],
  unknown_key: [
    [
      /^unknown key (.*), ignored$/,
      ([, key = '']) => `clé inconnue ${key}, ignorée`,
    ],
  ],
  default_profile_unknown: [
    [
      /^defaultProfile\.name (.*) is not a Profile/,
      ([, name = '']) =>
        `defaultProfile.name ${name} n’est pas un Profil : /mcp expose tous les serveurs`,
    ],
  ],
  profile_unknown_entry: [
    [
      /^the Profile cites (.*), which is not an entry/,
      ([, names = '']) =>
        `le Profil cite ${names}, qui n’est pas une entrée : il est servi avec les serveurs trouvés`,
    ],
  ],
  profile_unknown_tool: [
    [
      /^the Profile hides (.*), which no Snapshot knows/,
      ([, names = '']) =>
        `le Profil masque ${names}, qu’aucun Instantané ne connaît comme tool : le masque s’applique si le tool apparaît`,
    ],
  ],
  profile_unknown_selected_tool: [
    [
      /^the Profile selects (.*), which no Snapshot knows/,
      ([, names = '']) =>
        `le Profil sélectionne ${names}, qu’aucun Instantané ne connaît comme tool : la Sélection s’applique si le tool apparaît`,
    ],
  ],
  profile_hide_and_only: [
    [
      /^the Profile hides and selects on (.*): the Selection applies/,
      ([, names = '']) =>
        `le Profil masque et sélectionne sur ${names} : la Sélection s’applique, le masque de ce serveur est ignoré`,
    ],
  ],
  instructions_truncated: [
    [
      /^the instructions pass (\d+) characters/,
      ([, limit = '']) =>
        `les instructions dépassent ${limit} caractères : les derniers serveurs sont coupés`,
    ],
    [
      /^the instructions of the Profile pass (\d+) characters/,
      ([, limit = '']) =>
        `les instructions du Profil dépassent ${limit} caractères : elles sont coupées`,
    ],
  ],
  secret_plaintext: [
    [
      /^(.*?) looks? like a secret/,
      ([, names = '']) =>
        `${names} ${names.includes(',') ? 'ressemblent' : 'ressemble'} à un secret écrit en clair : à déplacer dans le Coffre`,
    ],
  ],
  secret_in_command_line: [
    [
      /^(.*?) holds? a Secret/,
      ([, names = '']) =>
        `${names} : un Secret est développé dans la commande ou les arguments, sa valeur apparaît dans ps et /proc/<pid>/cmdline`,
    ],
  ],
  name_collision: [
    [
      /^the exposed name (.*) is already taken/,
      ([, name = '']) =>
        `le nom exposé ${name} est déjà pris : le tool n’est pas exposé`,
    ],
  ],
  name_too_long: [
    [
      /^the exposed name (.*) has (\d+) characters, over the limit of (\d+)/,
      ([, name = '', length = '', limit = '']) =>
        `le nom exposé ${name} fait ${length} caractères, au-delà de la limite de ${limit}`,
    ],
  ],
};

/** Every Problem reads in French, with the names and the quote the Gateway gave. */
export function problemText({ code, message, line, column }: Problem): string {
  const fixed = FIXED_TEXT[code];
  if (fixed !== undefined) return fixed;
  for (const [pattern, text] of DETAILED[code] ?? []) {
    const match = pattern.exec(message);
    if (match !== null) return text([...match]);
  }
  const lead = LEAD[code];
  if (lead === undefined) return message;
  const place =
    line !== undefined && column !== undefined
      ? ` (ligne ${line}, colonne ${column})`
      : '';
  return `${lead}${place} : ${message}`;
}

/**
 * The global banner: a count, and the list of Problems. A Problem that has a
 * place on screen is a button that goes there.
 */
export function ProblemsBanner({
  problems,
  unseen,
  canOpen,
  onOpen,
}: {
  problems: readonly Problem[];
  /** The servers with Runtime errors the operator has not seen yet. */
  unseen: ReadonlyArray<{ name: string; count: number }>;
  canOpen: (problem: Problem) => boolean;
  onOpen: (problem: Problem) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <ProblemsList problems={problems} canOpen={canOpen} onOpen={onOpen} />
      <UnseenErrors unseen={unseen} />
    </div>
  );
}

function UnseenLink({ name, count }: { name: string; count: number }) {
  const href = `/servers/${encodeURIComponent(name)}`;
  const leave = useGuardedLink(href);
  return (
    <Link href={href} onClick={leave} className="mono-inline underline">
      {name} ({count})
    </Link>
  );
}

/** The count of Runtime errors not seen yet, and the pages where to read them. */
function UnseenErrors({
  unseen,
}: {
  unseen: ReadonlyArray<{ name: string; count: number }>;
}) {
  if (unseen.length === 0) return null;
  const total = unseen.reduce((sum, { count }) => sum + count, 0);
  return (
    <Alert variant="warning" className="flex flex-wrap items-center gap-x-3">
      <span className="font-medium">
        {plural(
          total,
          'erreur d’exécution non vue',
          'erreurs d’exécution non vues',
        )}
      </span>
      <ul className="flex flex-wrap gap-x-3">
        {unseen.map(({ name, count }) => (
          <li key={name}>
            <UnseenLink name={name} count={count} />
          </li>
        ))}
      </ul>
    </Alert>
  );
}

function ProblemsList({
  problems,
  canOpen,
  onOpen,
}: {
  problems: readonly Problem[];
  canOpen: (problem: Problem) => boolean;
  onOpen: (problem: Problem) => void;
}) {
  const [open, setOpen] = useState(false);

  if (problems.length === 0) {
    return (
      <Alert variant="success" className="flex items-center gap-2">
        Aucun problème
      </Alert>
    );
  }

  const errors = problems.filter(({ severity }) => severity === 'error').length;
  const warnings = problems.length - errors;
  const summary = [
    errors > 0 && plural(errors, 'erreur', 'erreurs'),
    warnings > 0 && plural(warnings, 'avertissement', 'avertissements'),
  ]
    .filter((part) => part !== false)
    .join(', ');

  return (
    <Alert variant={errors > 0 ? 'destructive' : 'warning'} className="p-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="problems-list"
        onClick={() => setOpen(!open)}
        className="focus-ring flex w-full items-center gap-2 rounded-(--radius-card) py-3 pr-4 pl-10 text-left font-medium outline-none"
      >
        <span>
          {plural(problems.length, 'problème', 'problèmes')}
          <span className="font-normal text-(color:--muted-foreground)">
            {' '}
            ({summary})
          </span>
        </span>
        <ChevronDown
          className={cn(
            'ml-auto size-4 transition-transform',
            open && 'rotate-180',
          )}
          aria-hidden
        />
      </button>
      {open && (
        <ul
          id="problems-list"
          className="flex flex-col border-t border-(color:--border)"
        >
          {problems.map((problem) => {
            const text = (
              <>
                <span className="font-medium">{carrierLabel(problem)}</span>
                <span className="text-(color:--foreground)">
                  {' '}
                  {problemText(problem)}
                </span>
              </>
            );
            return (
              <li
                key={`${problem.code}:${problem.carrier.kind}:${problem.carrier.name ?? ''}:${problem.message}`}
                className="border-b border-(color:--border) last:border-b-0"
              >
                {canOpen(problem) ? (
                  <button
                    type="button"
                    onClick={() => onOpen(problem)}
                    className="focus-ring w-full px-4 py-2 text-left text-sm outline-none transition-colors duration-150 hover:bg-(color:--accent)"
                  >
                    {text}
                  </button>
                ) : (
                  <p className="px-4 py-2 text-sm">{text}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </Alert>
  );
}
