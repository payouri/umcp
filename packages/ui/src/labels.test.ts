import { expect, test } from 'bun:test';
import { planEntry } from '@umcp/contracts';
import { fr } from './i18n/fr/index.ts';
import './labels.ts';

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
  expect(fr.states.level.critical).toBe('critique');
  expect(fr.states.level.error).toBe('erreur');
});
