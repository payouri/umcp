import { expect, test } from 'bun:test';
import { en } from './en/index.ts';
import { fr } from './fr/index.ts';

test.each([
  [0, 0, 'Aucun Secret écrit, aucun gardé.'],
  [0, 1, 'Aucun Secret écrit, 1 gardé tel quel.'],
  [0, 2, 'Aucun Secret écrit, 2 gardés tels quels.'],
  [1, 0, '1 Secret écrit, aucun gardé.'],
  [1, 1, '1 Secret écrit, 1 gardé tel quel.'],
  [1, 2, '1 Secret écrit, 2 gardés tels quels.'],
  [3, 0, '3 Secrets écrits, aucun gardé.'],
  [3, 1, '3 Secrets écrits, 1 gardé tel quel.'],
  [3, 2, '3 Secrets écrits, 2 gardés tels quels.'],
])('a restore of %i written and %i kept, in French', (written, kept, text) => {
  expect(fr.backup.restored(written, kept)).toBe(text);
});

test.each([
  [0, 0, 'No secrets written, none kept.'],
  [0, 1, 'No secrets written, 1 kept as it was.'],
  [0, 2, 'No secrets written, 2 kept as they were.'],
  [1, 0, '1 secret written, none kept.'],
  [1, 1, '1 secret written, 1 kept as it was.'],
  [1, 2, '1 secret written, 2 kept as they were.'],
  [3, 0, '3 secrets written, none kept.'],
  [3, 1, '3 secrets written, 1 kept as it was.'],
  [3, 2, '3 secrets written, 2 kept as they were.'],
])('a restore of %i written and %i kept, in English', (written, kept, text) => {
  expect(en.backup.restored(written, kept)).toBe(text);
});
