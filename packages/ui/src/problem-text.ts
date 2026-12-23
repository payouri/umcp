import type { Problem, ProblemCode } from '@umcp/contracts';
import {
  describeFault,
  describeIssues,
  NAME_FAULT,
  VERSION_FAULT,
} from './fault-text.ts';
import { describeCause } from './runtime-error-text.ts';
import { probeFailureIn, reasonText } from './server-detail-model.ts';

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

/** Also shown on the card of the Secret, which is why it is shared. */
export const SECRET_TOO_SHORT_TEXT =
  'ce Secret est très court : il est masqué, mais une valeur courte peut apparaître par hasard dans un journal, le masquage n’est donc pas fiable';

/** The codes whose French text does not depend on the message. */
const FIXED_TEXT: Partial<Record<ProblemCode, string>> = {
  launched_with_wrapper:
    'la commande est lancée telle quelle, avec son wrapper, car ses options ne sont pas reconnues',
  memory_max_ignored: 'memoryMax est ignoré en mode groupe de processus',
  gateway_memory_max_ignored:
    'gatewayMemoryMax est ignoré en mode groupe de processus',
  secret_too_short: SECRET_TOO_SHORT_TEXT,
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

/** The causes the Gateway names itself: any other is quoted as it is. */
function collectorCause(cause: string): string {
  if (cause === 'connection refused') return 'connexion refusée';
  if (cause === 'timeout') return 'délai dépassé';
  return cause.replace(/^HTTP (\d+)$/, 'code HTTP $1');
}

/**
 * The Gateway writes `message` in English and sends no structured field, so
 * the names a text needs are read back from the message it builds.
 */
const DETAILED: Partial<
  Record<ProblemCode, ReadonlyArray<[RegExp, (match: string[]) => string]>>
> = {
  collector_unreachable: [
    [
      /^the collector at (.*) is unreachable: ([\s\S]*)$/,
      ([, endpoint = '', cause = '']) =>
        `Collecteur injoignable à ${endpoint} : ${collectorCause(cause)}`,
    ],
  ],
  payloads_logged: [
    [
      / and sent to the collector,/,
      () =>
        'les arguments et les résultats de chaque appel de tool sont écrits dans le journal (--log-payloads) et envoyés au Collecteur, masqués et coupés à 4 Kio',
    ],
    [
      /./,
      () =>
        'les arguments et les résultats de chaque appel de tool sont écrits dans le journal (--log-payloads), masqués et coupés à 4 Kio',
    ],
  ],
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
      ([, cause = '']) => {
        const twice = probeFailureIn(cause);
        return `découverte en échec, aucun tool exposé : ${twice === undefined ? describeCause(cause) : reasonText(twice)}`;
      },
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
  otel_secret_unusable: [
    [
      /^the Secret (.*) of settings\.otel\.headers is absent or empty/,
      ([, names = '']) =>
        `${names.includes(',') ? 'les Secrets' : 'le Secret'} ${names}, ${names.includes(',') ? 'cités par des en-têtes' : 'cité par un en-tête'} du Collecteur, ${names.includes(',') ? 'sont absents ou vides' : 'est absent ou vide'} : rien n’est envoyé au Collecteur`,
    ],
    [
      /^the Secret (.*) of settings\.otel\.headers holds/,
      ([, names = '']) =>
        `${names.includes(',') ? 'les Secrets' : 'le Secret'} ${names} ${names.includes(',') ? 'contiennent' : 'contient'} un saut de ligne ou un caractère hors Latin-1, qu’un en-tête n’accepte pas : rien n’est envoyé au Collecteur`,
    ],
  ],
  secret_plaintext: [
    [
      /^settings\.otel\.headers\.(\S+) looks like a secret/,
      ([, header = '']) =>
        `l’en-tête ${header} du Collecteur ressemble à un secret écrit en clair : créez un Secret, puis citez-le par \${secret:<nom>} dans la Config`,
    ],
    [
      /^(.*?) looks? like a secret/,
      ([, names = '']) =>
        `${names} ${names.includes(',') ? 'ressemblent' : 'ressemble'} à un secret écrit en clair : à déplacer dans le Coffre`,
    ],
  ],
  gateway_memory_limit_failed: [
    [
      /^.*could not be written, so the ceiling stays at (\S+): ([\s\S]*)$/,
      ([, kept = '', cause = '']) =>
        `le memory.max du Gateway n’a pas pu être écrit, le plafond reste à ${kept} : ${cause}`,
    ],
    [
      /^.*could not be written, so a leak is not capped: ([\s\S]*)$/,
      ([, cause = '']) =>
        `le memory.max du Gateway n’a pas pu être écrit, une fuite n’est donc pas plafonnée : ${cause}`,
    ],
  ],
  gateway_memory_max_too_low: [
    [
      /^settings\.gatewayMemoryMax (\S+) is under the (\S+) the Gateway uses: the ceiling stays at (\S+)$/,
      ([, asked = '', used = '', kept = '']) =>
        `gatewayMemoryMax ${asked} est sous les ${used} que le Gateway utilise : le plafond reste à ${kept}`,
    ],
    [
      /^settings\.gatewayMemoryMax (\S+) is under the (\S+) the Gateway uses/,
      ([, asked = '', used = '']) =>
        `gatewayMemoryMax ${asked} est sous les ${used} que le Gateway utilise : aucun plafond n’est écrit`,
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

const issues = (reasons: string) => describeIssues(reasons).join(' ');

/** The messages of the codes above that hold English, turned into French. */
const QUOTED: Partial<Record<ProblemCode, (message: string) => string>> = {
  entry_invalid: issues,
  entry_failed: describeCause,
  setting_discarded: (message) => {
    if (message === 'settings must be an object: the defaults apply') {
      return 'settings doit être un objet : les valeurs par défaut s’appliquent.';
    }
    const [, field, reasons] =
      /^settings\.([^:]+): ([\s\S]*); the default applies$/.exec(message) ?? [];
    if (field === undefined || reasons === undefined) return message;
    // `otel` is an object: its reasons each start with their own field.
    const faults =
      field === 'otel'
        ? issues(reasons)
        : reasons
            .split('; ')
            .map((reason) => describeFault(field, reason))
            .join(' ');
    return `settings.${field} : ${faults} La valeur par défaut s’applique.`;
  },
  profile_discarded: (message) => {
    if (message === 'profiles must be an object: no Profile applies') {
      return 'profiles doit être un objet : aucun Profil ne s’applique.';
    }
    if (message.startsWith('the Profile name must match ')) return NAME_FAULT;
    if (message.startsWith('a Profile must be a list')) {
      return 'Un Profil est une liste de noms d’entrées, ou un objet avec servers, hide et instructions.';
    }
    return message;
  },
  default_versions_discarded: (message) => {
    if (message === 'defaultVersions must be an object: no line applies') {
      return 'defaultVersions doit être un objet : aucune ligne ne s’applique.';
    }
    const registry =
      /^defaultVersions\.(\S+) must be an object; the registry is dropped$/.exec(
        message,
      )?.[1];
    if (registry !== undefined) {
      return `defaultVersions.${registry} doit être un objet : tout le registre est écarté.`;
    }
    const line =
      /^(defaultVersions\.[\s\S]+) must be an exact version; the line is dropped$/.exec(
        message,
      )?.[1];
    return line === undefined ? message : `${line} : ${VERSION_FAULT}`;
  },
  default_profile_discarded: (message) => {
    const reasons = /^defaultProfile: ([\s\S]*); treated as absent$/.exec(
      message,
    )?.[1];
    return reasons === undefined ? message : issues(reasons);
  },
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
  // The two attempts say it all: the count of crashes around them is left out.
  const twice = code === 'entry_failed' ? probeFailureIn(message) : undefined;
  if (twice !== undefined) return `${lead} : ${reasonText(twice)}`;
  const place =
    line !== undefined && column !== undefined
      ? ` (ligne ${line}, colonne ${column})`
      : '';
  const quoted = QUOTED[code]?.(message) ?? message;
  return `${lead}${place} : ${quoted}`;
}
