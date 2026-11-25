import { expect, test } from 'bun:test';
import { exportFilename, toBase64 } from './backup-file.ts';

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
