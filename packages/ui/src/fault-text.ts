import {
  JSON_NOT_OBJECT,
  JSON_WITH_ENV,
  NAME_TAKEN,
  NAME_TAKEN_IN_LIST,
} from './fault-reasons.ts';
import type { Texts } from './i18n/fr/index.ts';

/**
 * The sentence of a validation fault, from its field and its message. The
 * message comes from a schema of `contracts`, in the French of the form or in
 * the English of the Gateway, or is one of the reasons written by hand. None
 * of the two schema languages reaches the screen.
 */

type Rule = readonly [RegExp, (t: Texts, match: RegExpExecArray) => string];

const DURATION_FIELDS: ReadonlySet<string> = new Set([
  'startupTimeout',
  'callTimeout',
]);

/** The reasons the Gateway, `contracts` and the editor write by hand. */
const WRITTEN: readonly Rule[] = [
  [/^must be at least 1ms/, (t) => t.faults.durationBounds],
  [/^must be a number with an optional/, (t) => t.faults.size],
  [/^write a number followed by M or G/, (t) => t.faults.gatewayMemory],
  [/^must be an http or https URL$/, (t) => t.faults.httpUrl],
  [
    /^must hold no line break and no character outside Latin-1$/,
    (t) => t.faults.headerValue,
  ],
  [/^must be an exact version/, (t) => t.faults.version],
  [/^the (Profile )?name must match /, (t) => t.faults.name],
  [
    /^a secret reference is not allowed in command or args$/,
    (t) => t.faults.secretInCommand,
  ],
  [
    /^a secret reference must be the whole value/,
    (t) => t.faults.wholeReference,
  ],
  [
    /^environment reference not supported/,
    (t) => t.faults.environmentReference,
  ],
  [
    /^docker run (-[dt]) breaks the stdio relay/,
    (t, [, option = '']) => t.faults.dockerRelay(option),
  ],
  [
    /^(.*): only an exact version or latest is supported \("(.*)" is a range or a tag\)\. Write (.*)$/,
    (t, [, written = '', version = '', fix = '']) =>
      t.faults.rangeOrTag(written, version, fix),
  ],
  [
    /^(.*): only an exact version or latest is supported\. Write (.*)$/,
    (t, [, written = '', fix = '']) => t.faults.inexactVersion(written, fix),
  ],
  // The French `planEntry` writes in `contracts`.
  [/^lettres minuscules, chiffres et « - »/, (t) => t.faults.name],
  [/^un nom de variable est vide$/, (t) => t.faults.emptyVariableName],
  [/^variable en double$/, (t) => t.faults.duplicateVariable],
  [
    /^« (.*) » n'est pas un nom de Secret valide$/,
    (t, [, name = '']) => t.faults.secretName(name),
  ],
  [/^valeur à remplir pour le Coffre$/, (t) => t.faults.fillForVault],
  [/^valeur à remplir, ou ligne à supprimer$/, (t) => t.faults.fillOrDelete],
  [/^saisissez la valeur en clair$/, (t) => t.faults.typeInClear],
  // The reasons of the editor and of the Add page.
  [new RegExp(`^${JSON_NOT_OBJECT}$`), (t) => t.faults.jsonNotObject],
  [new RegExp(`^${JSON_WITH_ENV}$`), (t) => t.faults.jsonWithEnv],
  [new RegExp(`^${NAME_TAKEN_IN_LIST}$`), (t) => t.faults.nameTakenInList],
  [new RegExp(`^${NAME_TAKEN}$`), (t) => t.faults.nameTaken],
];

/** How zod opens its own messages, in English and in French. */
const SCHEMA_MESSAGE =
  /^(Invalid |Too small|Too big|Unrecognized |Entrée invalide|Trop petit|Trop grand|Option invalide|Clé |Chaîne de caractères invalide|Nombre invalide)/;

const EXPECTED =
  /^(?:Invalid input: expected (\w+)|Entrée invalide : (.+?) attendu)/;

const EXPECTED_TYPE: Readonly<Record<string, 'text' | 'list' | 'yesNo'>> = {
  string: 'text',
  'chaîne de caractères': 'text',
  array: 'list',
  tableau: 'list',
  boolean: 'yesNo',
  booléen: 'yesNo',
};

const PATTERN =
  /^(Invalid string: must match pattern|Chaîne de caractères invalide : doit correspondre au motif)/;
const UNION = /^(Invalid input|Entrée invalide)$/;
const MISSING_COMMAND =
  /^(Too small|Trop petit)|received undefined$|indéfini reçu$/;

export function describeFault(
  t: Texts,
  field: string,
  message: string,
): string {
  for (const [pattern, text] of WRITTEN) {
    const match = pattern.exec(message);
    if (match !== null) return text(t, match);
  }
  // A refusal nobody listed: quoted as is.
  if (!SCHEMA_MESSAGE.test(message)) return message;
  if (field === 'command' && MISSING_COMMAND.test(message)) {
    return t.faults.commandRequired;
  }
  if (PATTERN.test(message)) {
    if (field === 'name') return t.faults.name;
    if (field === 'idleTimeout') return t.faults.durationOrNever;
    return DURATION_FIELDS.has(field) ? t.faults.duration : t.faults.invalid;
  }
  // `idleTimeout` is a union: whatever is wrong with it, zod says only that.
  if (field === 'idleTimeout' && UNION.test(message)) {
    return t.faults.durationOrNever;
  }
  const [, english, french] = EXPECTED.exec(message) ?? [];
  const expected = EXPECTED_TYPE[english ?? french ?? ''];
  return expected === undefined ? t.faults.invalid : t.faults[expected];
}

/** The start of `path: message`, as `formatIssues` of the Gateway writes it. */
const ISSUE =
  /^((?:type|command|args|env|disabled|startupTimeout|callTimeout|idleTimeout|memoryMax|confirmTools|name|enabled|endpoint|headers)(?:\..*?)?): ([\s\S]*)$/;

/** The reasons a Problem cites, `; ` between them, each with its field. */
export function describeIssues(t: Texts, reasons: string): string[] {
  return reasons.split('; ').map((reason) => {
    const [, path, message] = ISSUE.exec(reason) ?? [];
    if (path !== undefined && message !== undefined) {
      return t.faults.at(path, describeFault(t, path, message));
    }
    if (reason.startsWith('the name must match ')) {
      return t.faults.at('name', t.faults.name);
    }
    return describeFault(t, '', reason);
  });
}

/** The errors and warnings `parsePaste` and `splitEntry` write, in French. */
const PASTE: readonly Rule[] = [
  [
    /^JSON illisible : ([\s\S]*)$/,
    (t, [, cause = '']) => t.faults.paste.unreadable(cause),
  ],
  [/^Le collage doit être un objet JSON\.$/, (t) => t.faults.paste.notObject],
  [/^Aucune entrée dans le collage\.$/, (t) => t.faults.paste.empty],
  [
    /^L'entrée « (.*) » n'est pas un objet\.$/,
    (t, [, name = '']) => t.faults.paste.entryNotObject(name),
  ],
  [
    /^Entrée « (.*?) » : ([\s\S]*)$/,
    (t, [, name = '', cause = '']) =>
      t.faults.paste.inEntry(name, describePaste(t, cause)),
  ],
  [/^seuls les serveurs lancés/, (t) => t.faults.paste.stdioOnly],
  [/^`env` n'est pas un objet/, (t) => t.faults.paste.envShape],
  [
    /^Le nom « (.*) » ne suit pas la règle des noms : « (.*) » est proposé\.$/,
    (t, [, written = '', name = '']) => t.faults.paste.renamed(written, name),
  ],
  [
    /^args\.(\d+) contient une variable/,
    (t, [, index = '']) => t.faults.paste.argsVariable(index),
  ],
];

export function describePaste(t: Texts, message: string): string {
  for (const [pattern, text] of PASTE) {
    const match = pattern.exec(message);
    if (match !== null) return text(t, match);
  }
  return message;
}
