import { expect, test } from 'bun:test';
import { SECRET_NAME_PATTERN, SERVER_NAME_PATTERN } from '@umcp/contracts';
import { nameFault } from './name-fault.ts';

const secret = {
  pattern: SECRET_NAME_PATTERN,
  characters: 'lettres sans accent, chiffres, _ . / -',
  maxLength: 128,
};
const token = {
  pattern: SERVER_NAME_PATTERN,
  characters: 'minuscules sans accent, chiffres, tirets',
  maxLength: 32,
};

test('a name the pattern accepts has no fault, up to the last character', () => {
  expect(nameFault('mongo/cluster_0.main-a', secret)).toBeUndefined();
  expect(nameFault('a'.repeat(128), secret)).toBeUndefined();
  expect(nameFault('a'.repeat(32), token)).toBeUndefined();
});

test('a wrong first character says how to start', () => {
  const start = 'Commencez par une lettre ou un chiffre.';
  expect(nameFault('_____', secret)).toBe(start);
  expect(nameFault('/KEY', secret)).toBe(start);
  expect(nameFault('-ci', token)).toBe(start);
});

test('a refused character is named, whole, wherever it is', () => {
  expect(nameFault('clé', secret)).toBe(
    '«\u00a0é\u00a0» est refusé : lettres sans accent, chiffres, _ . / -.',
  );
  // An e and its accent as two code points, the way macOS writes file names.
  expect(nameFault('cle\u0301', secret)).toContain('«\u00a0e\u0301\u00a0»');
  expect(nameFault('😀x', secret)).toContain('«\u00a0😀\u00a0»');
  expect(nameFault('Agent', token)).toBe(
    '«\u00a0A\u00a0» est refusé : minuscules sans accent, chiffres, tirets.',
  );
  expect(nameFault('mon agent', token)).toBe(
    'Espace refusé : minuscules sans accent, chiffres, tirets.',
  );
});

test('a name too long gives the limit and the length typed', () => {
  expect(nameFault('a'.repeat(131), secret)).toBe(
    '128 caractères au plus (131 saisis).',
  );
  expect(nameFault('a'.repeat(33), token)).toBe(
    '32 caractères au plus (33 saisis).',
  );
});
