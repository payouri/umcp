import { expect, test } from 'bun:test';
import type { ServerState, StateServer } from '@umcp/contracts';
import { bindFrench } from '../test/french.ts';
import { crashRowReason as crashRowReasonIn } from './crash-text.ts';

const crashRowReason = bindFrench(crashRowReasonIn);

const now = Date.parse('2026-12-21T10:02:00.000Z');

const crash = {
  at: '2026-12-21T10:00:00.000Z',
  cause: 'exit',
  code: 1,
  signal: null,
  stderr_tail: [],
} satisfies NonNullable<StateServer['last_crash']>;

const server = (state: ServerState, more: Partial<StateServer> = {}) =>
  ({ state, last_error_seq: 0, calls: [], ...more }) satisfies StateServer;

test('a crashed row says how the process ended, and when', () => {
  expect(
    crashRowReason(server('crashed', { last_crash: crash, crashes: 1 }), now),
  ).toBe('le process s’est arrêté (code de sortie 1), il y a 2 min');
});

test('a failed row counts the crashes in a row and names the last one', () => {
  expect(
    crashRowReason(
      server('failed', {
        crashes: 5,
        last_crash: { ...crash, cause: 'hang', code: null },
      }),
      now,
    ),
  ).toBe(
    '5 crashs de suite, le dernier : le serveur ne répondait plus aux pings',
  );
});

test('a signal reads before a code, as on the server page', () => {
  expect(
    crashRowReason(
      server('crashed', { last_crash: { ...crash, signal: 'SIGKILL' } }),
      now,
    ),
  ).toBe('le process s’est arrêté (signal SIGKILL), il y a 2 min');
});

test('a failed row without its crash still counts the crashes', () => {
  expect(crashRowReason(server('failed'), now)).toBe('5 crashs de suite');
});

test('the other states, and a crashed row with no crash kept, have no reason', () => {
  expect(crashRowReason(server('crashed'), now)).toBeUndefined();
  expect(
    crashRowReason(server('running', { last_crash: crash }), now),
  ).toBeUndefined();
});
