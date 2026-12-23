import {
  SECRET_NAME_MAX_LENGTH,
  SECRET_NAME_PATTERN,
  SERVER_NAME_MAX_LENGTH,
  SERVER_NAME_PATTERN,
} from '@umcp/contracts';

interface NameRule {
  pattern: RegExp;
  /** The characters the pattern takes, in French, to open a sentence. */
  characters: string;
  maxLength: number;
}

export const SECRET_NAME_RULE: NameRule = {
  pattern: SECRET_NAME_PATTERN,
  characters: 'Lettres sans accent, chiffres, _ . / -',
  maxLength: SECRET_NAME_MAX_LENGTH,
};

/** Jetons and Profiles take the rule of the entries. */
export const SERVER_NAME_RULE: NameRule = {
  pattern: SERVER_NAME_PATTERN,
  characters: 'Minuscules sans accent, chiffres, tirets',
  maxLength: SERVER_NAME_MAX_LENGTH,
};

const INVISIBLE = /[\p{Cc}\p{Default_Ignorable_Code_Point}]/gu;

/** The help under a name field, before anything is wrong. */
export function nameHelp({ characters, maxLength }: NameRule): string {
  return `${characters}, ${maxLength} caractères au plus.`;
}

function codeOf(character: string): string {
  const hex = character.codePointAt(0)?.toString(16).toUpperCase() ?? '';
  return `U+${hex.padStart(4, '0')}`;
}

/**
 * The one thing to do to a name its pattern refuses, in French; undefined when
 * the name is valid. The text stays the same while the fault does: it shows in
 * an alert, which screen readers read again at each change. Every pattern takes
 * a letter first, so a character is tried behind one.
 */
export function nameFault(
  name: string,
  { pattern, characters, maxLength }: NameRule,
): string | undefined {
  if (pattern.test(name)) return undefined;
  const accepts = (text: string) => pattern.test(`a${text}`);
  const refused = Array.from(
    new Intl.Segmenter('fr').segment(name),
    ({ segment }) => segment,
  ).find((character) => !accepts(character));
  if (refused !== undefined) {
    const [invisible] = refused.match(INVISIBLE) ?? [];
    if (invisible !== undefined && accepts(refused.replace(INVISIBLE, ''))) {
      return `Retirez le caractère invisible ${codeOf(invisible)}.`;
    }
    const what = /\s/.test(refused) ? "l'espace" : `«\u00a0${refused}\u00a0»`;
    return `Retirez ${what}. ${characters} seulement.`;
  }
  if (name.length > maxLength) {
    return `Raccourcissez le nom : ${maxLength} caractères au plus.`;
  }
  return 'Commencez par une lettre ou un chiffre.';
}
