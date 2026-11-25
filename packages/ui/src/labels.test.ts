import { expect, test } from 'bun:test';
import { planEntry } from '@umcp/contracts';
import { LEVEL_LABELS } from './labels.ts';

test('the reasons of a refused entry are in French', () => {
  const { faults } = planEntry(
    'demo',
    { type: 'stdio', command: 'node', idleTimeout: '1h30m' },
    [],
  );
  expect(faults.length).toBeGreaterThan(0);
  for (const fault of faults) {
    expect(fault.message).not.toMatch(/Invalid|expected|received/);
  }
});

test('every level of a Runtime error has a French term', () => {
  expect(LEVEL_LABELS.critical).toBe('critique');
  expect(LEVEL_LABELS.error).toBe('erreur');
});
