import {
  SECRET_NAME_MAX_LENGTH,
  SECRET_NAME_PATTERN,
  SERVER_NAME_MAX_LENGTH,
  SERVER_NAME_PATTERN,
} from '@umcp/contracts';
import type { Texts } from './i18n/fr/index.ts';

interface NameRule {
  pattern: RegExp;
  /** The characters the pattern takes, as the catalogue names them. */
  characters: keyof Texts['faults']['names']['characters'];
  maxLength: number;
}

export const SECRET_NAME_RULE: NameRule = {
  pattern: SECRET_NAME_PATTERN,
  characters: 'secret',
  maxLength: SECRET_NAME_MAX_LENGTH,
};

/** Jetons and Profiles take the rule of the entries. */
export const SERVER_NAME_RULE: NameRule = {
  pattern: SERVER_NAME_PATTERN,
  characters: 'server',
  maxLength: SERVER_NAME_MAX_LENGTH,
};

const INVISIBLE = /[\p{Cc}\p{Default_Ignorable_Code_Point}]/gu;

/** The help under a name field, before anything is wrong. */
export function nameHelp(
  { faults: { names } }: Texts,
  { characters, maxLength }: NameRule,
): string {
  return names.help(names.characters[characters], maxLength);
}

function codeOf(character: string): string {
  const hex = character.codePointAt(0)?.toString(16).toUpperCase() ?? '';
  return `U+${hex.padStart(4, '0')}`;
}

/**
 * The one thing to do to a name its pattern refuses; undefined when
 * the name is valid. The text stays the same while the fault does: it shows in
 * an alert, which screen readers read again at each change. Every pattern takes
 * a letter first, so a character is tried behind one.
 */
export function nameFault(
  { faults: { names } }: Texts,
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
      return names.invisible(codeOf(invisible));
    }
    const allowed = names.characters[characters];
    return /\s/.test(refused)
      ? names.space(allowed)
      : names.refused(refused, allowed);
  }
  if (name.length > maxLength) {
    return names.tooLong(maxLength);
  }
  return names.start;
}
