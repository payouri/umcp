import { expect, test } from 'bun:test';
import { en } from './i18n/en/index.ts';
import { fr } from './i18n/fr/index.ts';
import {
  nameFault,
  nameHelp,
  SECRET_NAME_RULE,
  SERVER_NAME_RULE,
} from './name-fault.ts';

test('a name the pattern accepts has no fault, up to the last character', () => {
  expect(
    nameFault(fr, 'mongo/cluster_0.main-a', SECRET_NAME_RULE),
  ).toBeUndefined();
  expect(nameFault(fr, 'a'.repeat(128), SECRET_NAME_RULE)).toBeUndefined();
  expect(nameFault(fr, 'a'.repeat(32), SERVER_NAME_RULE)).toBeUndefined();
});

test('the help gives the characters and the length', () => {
  expect(nameHelp(fr, SECRET_NAME_RULE)).toBe(
    'Lettres sans accent, chiffres, _ . / -, 128 caractères au plus.',
  );
  expect(nameHelp(fr, SERVER_NAME_RULE)).toBe(
    'Minuscules sans accent, chiffres, tirets, 32 caractères au plus.',
  );
});

test('a wrong first character says how to start', () => {
  const start = 'Commencez par une lettre ou un chiffre.';
  expect(nameFault(fr, '_____', SECRET_NAME_RULE)).toBe(start);
  expect(nameFault(fr, '/KEY', SECRET_NAME_RULE)).toBe(start);
  expect(nameFault(fr, '-ci', SERVER_NAME_RULE)).toBe(start);
});

test('a refused character is to be removed, named whole, wherever it is', () => {
  expect(nameFault(fr, 'clé', SECRET_NAME_RULE)).toBe(
    'Retirez «\u00a0é\u00a0». Lettres sans accent, chiffres, _ . / - seulement.',
  );
  // An e and its accent as two code points, the way macOS writes file names.
  expect(nameFault(fr, 'cle\u0301', SECRET_NAME_RULE)).toContain(
    '«\u00a0e\u0301\u00a0»',
  );
  expect(nameFault(fr, '😀x', SECRET_NAME_RULE)).toContain('«\u00a0😀\u00a0»');
  expect(nameFault(fr, 'Agent', SERVER_NAME_RULE)).toBe(
    'Retirez «\u00a0A\u00a0». Minuscules sans accent, chiffres, tirets seulement.',
  );
  expect(nameFault(fr, 'mon agent', SERVER_NAME_RULE)).toBe(
    "Retirez l'espace. Minuscules sans accent, chiffres, tirets seulement.",
  );
});

test.each([
  ['a zero-width space', 'key\u200b', 'U+200B'],
  ['a joiner stuck to a valid letter', 'key\u200d', 'U+200D'],
  ['a byte order mark, which also counts as a space', '\ufeffkey', 'U+FEFF'],
  ['a tab', 'key\t', 'U+0009'],
])('%s is named by its code', (_, name, code) => {
  expect(nameFault(fr, name, SECRET_NAME_RULE)).toBe(
    `Retirez le caractère invisible ${code}.`,
  );
});

test('a joiner inside an emoji leaves the emoji at fault', () => {
  expect(nameFault(fr, 'a👩\u200d💻', SECRET_NAME_RULE)).toContain(
    '«\u00a0👩\u200d💻\u00a0»',
  );
});

test('a name too long says to shorten it, in words that typing does not change', () => {
  const tooLong = 'Raccourcissez le nom : 128 caractères au plus.';
  expect(nameFault(fr, 'a'.repeat(129), SECRET_NAME_RULE)).toBe(tooLong);
  expect(nameFault(fr, 'a'.repeat(130), SECRET_NAME_RULE)).toBe(tooLong);
  expect(nameFault(fr, 'a'.repeat(33), SERVER_NAME_RULE)).toBe(
    'Raccourcissez le nom : 32 caractères au plus.',
  );
});

test.each([
  ['Agent', 'Remove “A”. Lowercase a-z, digits, hyphens only.'],
  ['my agent', 'Remove the space. Lowercase a-z, digits, hyphens only.'],
  ['key\u200b', 'Remove the invisible character U+200B.'],
  ['a'.repeat(33), 'Shorten the name: 32 characters at most.'],
  ['-ci', 'Start with a letter or a digit.'],
])('the fault of %j reads in English', (name, text) => {
  expect(nameFault(en, name, SERVER_NAME_RULE)).toBe(text);
});
