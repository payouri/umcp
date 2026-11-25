import { expect, test } from 'bun:test';
import { createRuntimeErrorLog, MAX_RUNTIME_ERRORS } from './runtime-errors.ts';

const make = () =>
  createRuntimeErrorLog({ now: () => 0, mask: (text) => text });

test('only error and worse become Runtime errors, numbered from 1', () => {
  const log = make();
  expect(log.record({ level: 'warning', data: 'meh' })).toBeUndefined();
  expect(log.record({ level: 'info', data: 'meh' })).toBeUndefined();
  expect(log.record({ level: 'error', data: 'a' })?.seq).toBe(1);
  expect(log.record({ level: 'emergency', data: 'b' })?.seq).toBe(2);
  expect(log.lastSeq).toBe(2);
  expect(log.since(1).map(({ message }) => message)).toEqual(['b']);
});

test('a Module alert keeps its module, reason and tool, and a text stays a text', () => {
  const log = make();
  const alert = log.record({
    level: 'error',
    logger: 'fs',
    data: { module: 'fs', reason: 'contract_mismatch', tool: 'fs_search' },
  });
  expect(alert?.alert).toEqual({
    module: 'fs',
    reason: 'contract_mismatch',
    tool: 'fs_search',
  });
  expect(log.record({ level: 'error', data: 'boom' })?.alert).toBeUndefined();
  expect(
    log.record({ level: 'error', data: { module: 'fs', reason: 'other' } })
      ?.alert,
  ).toBeUndefined();
});

test('the message is masked', () => {
  const log = createRuntimeErrorLog({
    now: () => 0,
    mask: (text) => text.replace('hunter2', '***'),
  });
  expect(log.record({ level: 'error', data: 'key hunter2' })?.message).toBe(
    'key ***',
  );
});

test('50 are kept, the oldest dropped, and the sequence goes on', () => {
  const log = make();
  for (let i = 0; i < MAX_RUNTIME_ERRORS + 5; i++) {
    log.record({ level: 'error', data: String(i) });
  }
  const kept = log.since();
  expect(kept).toHaveLength(MAX_RUNTIME_ERRORS);
  expect(kept[0]?.seq).toBe(6);
  expect(log.lastSeq).toBe(MAX_RUNTIME_ERRORS + 5);
  expect(log.last?.seq).toBe(MAX_RUNTIME_ERRORS + 5);
});

test('the logger and the alert fields are masked, as the message is', () => {
  const log = createRuntimeErrorLog({
    now: () => 0,
    mask: (text) => text.replace('hunter2', '***'),
  });
  const error = log.record({
    level: 'error',
    logger: 'mongodb://u:hunter2@h/db',
    data: { module: 'fs', reason: 'auth_rejected', tool: 'hunter2' },
  });
  expect(error?.logger).toBe('mongodb://u:***@h/db');
  expect(error?.alert).toEqual({
    module: 'fs',
    reason: 'auth_rejected',
    tool: '***',
  });
  expect(JSON.stringify(log.since())).not.toContain('hunter2');
});
