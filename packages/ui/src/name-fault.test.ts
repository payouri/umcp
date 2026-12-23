import { expect, test } from 'bun:test';
import {
  nameFault,
  nameHelp,
  SECRET_NAME_RULE,
  SERVER_NAME_RULE,
} from './name-fault.ts';

test('a name the pattern accepts has no fault, up to the last character', () => {
  expect(nameFault('mongo/cluster_0.main-a', SECRET_NAME_RULE)).toBeUndefined();
  expect(nameFault('a'.repeat(128), SECRET_NAME_RULE)).toBeUndefined();
  expect(nameFault('a'.repeat(32), SERVER_NAME_RULE)).toBeUndefined();
});

test('the help gives the characters and the length', () => {
  expect(nameHelp(SECRET_NAME_RULE)).toBe(
    'Lettres sans accent, chiffres, _ . / -, 128 caractères au plus.',
  );
  expect(nameHelp(SERVER_NAME_RULE)).toBe(
    'Minuscules sans accent, chiffres, tirets, 32 caractères au plus.',
  );
});

test('a wrong first character says how to start', () => {
  const start = 'Commencez par une lettre ou un chiffre.';
  expect(nameFault('_____', SECRET_NAME_RULE)).toBe(start);
  expect(nameFault('/KEY', SECRET_NAME_RULE)).toBe(start);
  expect(nameFault('-ci', SERVER_NAME_RULE)).toBe(start);
});

test('a refused character is to be removed, named whole, wherever it is', () => {
  expect(nameFault('clé', SECRET_NAME_RULE)).toBe(
    'Retirez «\u00a0é\u00a0». Lettres sans accent, chiffres, _ . / - seulement.',
  );
  // An e and its accent as two code points, the way macOS writes file names.
  expect(nameFault('cle\u0301', SECRET_NAME_RULE)).toContain(
    '«\u00a0e\u0301\u00a0»',
  );
  expect(nameFault('😀x', SECRET_NAME_RULE)).toContain('«\u00a0😀\u00a0»');
  expect(nameFault('Agent', SERVER_NAME_RULE)).toBe(
    'Retirez «\u00a0A\u00a0». Minuscules sans accent, chiffres, tirets seulement.',
  );
  expect(nameFault('mon agent', SERVER_NAME_RULE)).toBe(
    "Retirez l'espace. Minuscules sans accent, chiffres, tirets seulement.",
  );
});

test.each([
  ['a zero-width space', 'key\u200b', 'U+200B'],
  ['a joiner stuck to a valid letter', 'key\u200d', 'U+200D'],
  ['a byte order mark, which also counts as a space', '\ufeffkey', 'U+FEFF'],
  ['a tab', 'key\t', 'U+0009'],
])('%s is named by its code', (_, name, code) => {
  expect(nameFault(name, SECRET_NAME_RULE)).toBe(
    `Retirez le caractère invisible ${code}.`,
  );
});

test('a joiner inside an emoji leaves the emoji at fault', () => {
  expect(nameFault('a👩\u200d💻', SECRET_NAME_RULE)).toContain(
    '«\u00a0👩\u200d💻\u00a0»',
  );
});

test('a name too long says to shorten it, in words that typing does not change', () => {
  const tooLong = 'Raccourcissez le nom : 128 caractères au plus.';
  expect(nameFault('a'.repeat(129), SECRET_NAME_RULE)).toBe(tooLong);
  expect(nameFault('a'.repeat(130), SECRET_NAME_RULE)).toBe(tooLong);
  expect(nameFault('a'.repeat(33), SERVER_NAME_RULE)).toBe(
    'Raccourcissez le nom : 32 caractères au plus.',
  );
});
