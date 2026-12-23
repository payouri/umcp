/**
 * The sentence of a validation fault, from its field and its message. The
 * message comes from a schema of `contracts`, in the French of the form or in
 * the English of the Gateway, or is one of the reasons written by hand. None
 * of the two schema languages reaches the screen.
 */

import { MIN_GATEWAY_MEMORY_MAX } from '@umcp/contracts';

export const NAME_FAULT =
  'Lettres minuscules, chiffres et tirets, 32 caractères au plus.';
export const VERSION_FAULT = 'Une version exacte, sans intervalle ni tag.';
export const GATEWAY_MEMORY_FAULT = `Il faut un nombre suivi de M ou G, ${MIN_GATEWAY_MEMORY_MAX} au moins.`;

const DURATION = 'Une durée comme 30s, 5m ou 1h.';
const DURATION_OR_NEVER =
  'Une durée comme 30s, 5m ou 1h, ou never pour ne jamais arrêter le serveur.';
const UNKNOWN = 'Valeur invalide.';

const DURATION_FIELDS: Readonly<Record<string, string>> = {
  startupTimeout: DURATION,
  callTimeout: DURATION,
  idleTimeout: DURATION_OR_NEVER,
};

type Rule = readonly [RegExp, (match: RegExpExecArray) => string];

/** The reasons the Gateway and `contracts` write by hand, in English. */
const WRITTEN: readonly Rule[] = [
  [/^must be at least 1ms/, () => 'Une durée entre 1ms et 596h.'],
  [/^must be a number with an optional/, () => 'Une taille comme 512M ou 1G.'],
  [/^write a number followed by M or G/, () => GATEWAY_MEMORY_FAULT],
  [/^must be an http or https URL$/, () => 'Une URL en http ou https.'],
  [
    /^must hold no line break and no character outside Latin-1$/,
    () => 'Un en-tête n’accepte ni saut de ligne ni caractère hors Latin-1.',
  ],
  [/^must be an exact version/, () => VERSION_FAULT],
  [/^the (Profile )?name must match /, () => NAME_FAULT],
  [
    /^a secret reference is not allowed in command or args$/,
    () =>
      'Un Secret ne peut pas aller dans la commande ni les arguments : passez-le par une variable d’environnement.',
  ],
  [
    /^a secret reference must be the whole value/,
    () =>
      'La référence doit occuper toute la valeur et nommer un Secret valide.',
  ],
  [
    /^environment reference not supported/,
    () =>
      'Les références à l’environnement ne sont pas prises en charge : utilisez `${secret:…}`.',
  ],
  [
    /^docker run (-[dt]) breaks the stdio relay/,
    ([, option = '']) =>
      `L’option docker run ${option} coupe le relais stdio : le serveur MCP parle sur l’entrée et la sortie du conteneur. Retirez ${option}.`,
  ],
  [
    /^(.*): only an exact version or latest is supported \("(.*)" is a range or a tag\)\. Write (.*)$/,
    ([, written = '', version = '', fix = '']) =>
      `${written} : seule une version exacte ou latest est prise en charge, et « ${version} » est un intervalle ou un tag. Écrivez ${fix}.`,
  ],
  [
    /^(.*): only an exact version or latest is supported\. Write (.*)$/,
    ([, written = '', fix = '']) =>
      `${written} : seule une version exacte ou latest est prise en charge. Écrivez ${fix}.`,
  ],
];

/** How zod opens its own messages, in English and in French. */
const SCHEMA_MESSAGE =
  /^(Invalid |Too small|Too big|Unrecognized |Entrée invalide|Trop petit|Trop grand|Option invalide|Clé |Chaîne de caractères invalide|Nombre invalide)/;

const EXPECTED =
  /^(?:Invalid input: expected (\w+)|Entrée invalide : (.+?) attendu)/;

const EXPECTED_TYPE: Readonly<Record<string, string>> = {
  string: 'Un texte est attendu.',
  'chaîne de caractères': 'Un texte est attendu.',
  array: 'Une liste est attendue.',
  tableau: 'Une liste est attendue.',
  boolean: 'Oui ou non est attendu : true ou false.',
  booléen: 'Oui ou non est attendu : true ou false.',
};

const PATTERN =
  /^(Invalid string: must match pattern|Chaîne de caractères invalide : doit correspondre au motif)/;
const UNION = /^(Invalid input|Entrée invalide)$/;
const MISSING_COMMAND =
  /^(Too small|Trop petit)|received undefined$|indéfini reçu$/;
/** The name rule as `planEntry` words it. */
const PLANNED_NAME = /^lettres minuscules, chiffres/;

export function describeFault(field: string, message: string): string {
  for (const [pattern, text] of WRITTEN) {
    const match = pattern.exec(message);
    if (match !== null) return text(match);
  }
  if (field === 'name' && PLANNED_NAME.test(message)) return NAME_FAULT;
  // A reason already in French, or a refusal nobody listed: quoted as is.
  if (!SCHEMA_MESSAGE.test(message)) return message;
  if (field === 'command' && MISSING_COMMAND.test(message)) {
    return 'La commande est obligatoire.';
  }
  if (PATTERN.test(message)) {
    if (field === 'name') return NAME_FAULT;
    return DURATION_FIELDS[field] ?? UNKNOWN;
  }
  // `idleTimeout` is a union: whatever is wrong with it, zod says only that.
  if (field === 'idleTimeout' && UNION.test(message)) return DURATION_OR_NEVER;
  const [, english, french] = EXPECTED.exec(message) ?? [];
  return EXPECTED_TYPE[english ?? french ?? ''] ?? UNKNOWN;
}

/** The start of `path: message`, as `formatIssues` of the Gateway writes it. */
const ISSUE =
  /^((?:type|command|args|env|disabled|startupTimeout|callTimeout|idleTimeout|memoryMax|confirmTools|name|enabled|endpoint|headers)(?:\..*?)?): ([\s\S]*)$/;

/** The reasons a Problem cites, `; ` between them, each with its field. */
export function describeIssues(reasons: string): string[] {
  return reasons.split('; ').map((reason) => {
    const [, path, message] = ISSUE.exec(reason) ?? [];
    if (path !== undefined && message !== undefined) {
      return `${path} : ${describeFault(path, message)}`;
    }
    if (reason.startsWith('the name must match ')) {
      return `name : ${NAME_FAULT}`;
    }
    return describeFault('', reason);
  });
}
