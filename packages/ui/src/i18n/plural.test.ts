import { expect, test } from 'bun:test';
import { plural } from './plural.ts';

const french = (count: number) =>
  plural('fr', count, {
    zero: 'Aucun serveur.',
    one: `${count} serveur actif.`,
    other: `${count} serveurs actifs.`,
  });
const english = (count: number) =>
  plural('en', count, {
    zero: 'No servers.',
    one: `${count} running server.`,
    other: `${count} running servers.`,
  });

test('French has a sentence for none, one and several', () => {
  expect([0, 1, 3].map(french)).toEqual([
    'Aucun serveur.',
    '1 serveur actif.',
    '3 serveurs actifs.',
  ]);
});

test('English has a sentence for none, one and several', () => {
  expect([0, 1, 3].map(english)).toEqual([
    'No servers.',
    '1 running server.',
    '3 running servers.',
  ]);
});

test('without a sentence for zero, it is singular in French and plural in English', () => {
  const forms = { one: 'singular', other: 'plural' };
  expect(plural('fr', 0, forms)).toBe('singular');
  expect(plural('en', 0, forms)).toBe('plural');
});
