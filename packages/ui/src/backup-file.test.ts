import { expect, test } from 'bun:test';
import { exportFilename, toBase64, restoreSummary } from './backup-file.ts';

test('toBase64 handles a file larger than one chunk', () => {
  const bytes = Uint8Array.from({ length: 100_000 }, (_, i) => i % 256);
  expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
});

test('exportFilename reads the Content-Disposition and has a fallback', () => {
  expect(
    exportFilename('attachment; filename="umcp-secrets-2026-11-25.age"'),
  ).toBe('umcp-secrets-2026-11-25.age');
  expect(exportFilename(null)).toBe('umcp-secrets.age');
});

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
])('a restore of %i written and %i kept', (written, kept, text) => {
  expect(restoreSummary(written, kept)).toBe(text);
});
