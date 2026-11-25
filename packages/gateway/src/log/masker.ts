export interface MaskedSecret {
  name: string;
  value: string;
}

export interface Masker {
  mask: (text: string) => string;
  maskDeep: <T>(value: T) => T;
  /**
   * Adds the Secrets that the Vault now holds. A value that was replaced or
   * deleted stays masked: the servers that launched with it still print it.
   */
  learn: (secrets: Iterable<MaskedSecret>) => void;
}

/** Below this length a value is masked all the same, but it can no longer be trusted (spec section 10.5). */
export const MIN_RELIABLE_SECRET_LENGTH = 8;

const placeholder = (name: string) => `«secret:${name}»`;

const escapedInJson = (text: string) => JSON.stringify(text).slice(1, -1);

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function parseObject(text: string): object | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return typeof parsed === 'object' && parsed !== null ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function* stringLeaves(value: unknown): Generator<string> {
  if (typeof value === 'string') yield value;
  else if (typeof value === 'object' && value !== null) {
    for (const part of Object.values(value)) yield* stringLeaves(part);
  }
}

const hex4 = (char: string, upper: boolean) => {
  const digits = char.charCodeAt(0).toString(16).padStart(4, '0');
  return `\\u${upper ? digits.toUpperCase() : digits}`;
};

// Other JSON encoders escape more than JSON.stringify does: Go writes & < > as
// \u0026, PHP and Java write / as \/, Python writes non-ASCII as \uXXXX.
// Every combination is a spelling, since one line can use several.
function encoderSpellings(text: string): string[] {
  const escapes = [
    (from: string, _upper: boolean) =>
      from.replace(/[&<>]/g, (c) => hex4(c, false)),
    (from: string, _upper: boolean) => from.replaceAll('/', '\\/'),
    (from: string, upper: boolean) =>
      from.replace(/[\u0080-\uffff]/g, (c) => hex4(c, upper)),
  ];
  const results: string[] = [];
  for (let subset = 1; subset < 1 << escapes.length; subset++) {
    for (const upper of [false, true]) {
      let current = escapedInJson(text);
      escapes.forEach((apply, index) => {
        if (subset & (1 << index)) current = apply(current, upper);
      });
      results.push(current);
    }
  }
  return results;
}

function spellings(value: string): Set<string> {
  const found = new Set<string>();
  const add = (text: string) => {
    if (text === '') return;
    found.add(text);
    found.add(escapedInJson(text));
    for (const spelling of encoderSpellings(text)) found.add(spelling);
  };
  add(value);
  const object = parseObject(value);
  if (object !== undefined) {
    add(JSON.stringify(object));
    for (const leaf of stringLeaves(object)) add(leaf);
  }
  return found;
}

export function createMasker(): Masker {
  let pattern: RegExp | undefined;
  const nameOf = new Map<string, string>();

  const mask = (text: string) =>
    pattern === undefined
      ? text
      : text.replace(pattern, (found) =>
          placeholder(nameOf.get(found) ?? 'unknown'),
        );

  const maskDeep = <T>(value: T): T => {
    if (typeof value === 'string') return mask(value) as T;
    if (Array.isArray(value)) return value.map(maskDeep) as T;
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(
        Object.entries(value).map(([key, part]) => [mask(key), maskDeep(part)]),
      ) as T;
    }
    return value;
  };

  return {
    mask,
    maskDeep,
    learn(secrets) {
      for (const { name, value } of secrets) {
        for (const spelling of spellings(value)) {
          if (!nameOf.has(spelling)) nameOf.set(spelling, name);
        }
      }
      // One pass, longest spelling first: a replacement is never masked again,
      // and a value that contains another one is masked whole.
      pattern =
        nameOf.size === 0
          ? undefined
          : new RegExp(
              [...nameOf.keys()]
                .sort((left, right) => right.length - left.length)
                .map(escapeRegExp)
                .join('|'),
              'g',
            );
    },
  };
}
