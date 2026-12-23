interface NameRule {
  pattern: RegExp;
  /** The characters the pattern takes, in French, for the message. */
  characters: string;
  maxLength: number;
}

/**
 * The one thing to fix in a name its pattern refuses, in French; undefined when
 * the name is valid. Every pattern takes a letter first, so a character is
 * tried behind one.
 */
export function nameFault(
  name: string,
  { pattern, characters, maxLength }: NameRule,
): string | undefined {
  if (pattern.test(name)) return undefined;
  const refused = Array.from(
    new Intl.Segmenter('fr').segment(name),
    ({ segment }) => segment,
  ).find((character) => !pattern.test(`a${character}`));
  if (refused !== undefined) {
    const what = /\s/.test(refused)
      ? 'Espace refusé'
      : `«\u00a0${refused}\u00a0» est refusé`;
    return `${what} : ${characters}.`;
  }
  if (name.length > maxLength) {
    return `${maxLength} caractères au plus (${name.length} saisis).`;
  }
  return 'Commencez par une lettre ou un chiffre.';
}
