import { expect, test } from 'bun:test';
import type { RuntimeError } from '@umcp/contracts';
import { describeRuntimeError } from './runtime-error-text.ts';

const base: RuntimeError = {
  seq: 1,
  at: '2026-01-01T00:00:00.000Z',
  level: 'error',
  message: '{"module":"fs"}',
};

test.each([
  ['auth_rejected', undefined, "Module fs : l'API a refusé la clé (401)"],
  ['unreachable', undefined, "Module fs : l'API est injoignable"],
  [
    'upstream_error',
    undefined,
    "Module fs : l'API a répondu par une erreur serveur (5xx)",
  ],
  [
    'contract_mismatch',
    'fs_search',
    "Module fs : la réponse de l'API ne suit plus le contrat (tool fs_search)",
  ],
] as const)('%s names the Module', (reason, tool, text) => {
  expect(
    describeRuntimeError({
      ...base,
      alert: { module: 'fs', reason, ...(tool && { tool }) },
    }),
  ).toBe(text);
});

test('an error without a known code shows what the server sent', () => {
  expect(describeRuntimeError({ ...base, message: 'disk on fire' })).toBe(
    'disk on fire',
  );
});
