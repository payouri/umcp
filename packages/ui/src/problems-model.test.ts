import { expect, test } from 'bun:test';
import type { Problem, ServerState } from '@umcp/contracts';
import { bindFrench } from '../test/french.ts';
import {
  announcement as announcementIn,
  newProblems,
  problemKey,
  stateShown,
} from './problems-model.ts';

const announcement = bindFrench(announcementIn);

const failed: Problem = {
  code: 'entry_failed',
  severity: 'error',
  carrier: { kind: 'entry', name: 'mongo' },
  message: '5 consecutive crashes',
};

const shortSecret: Problem = {
  code: 'secret_too_short',
  severity: 'warning',
  carrier: { kind: 'secret', name: 'db/pin' },
  message: 'the Secret is short',
};

const discovery: Problem = {
  code: 'discovery_failed',
  severity: 'error',
  carrier: { kind: 'entry', name: 'mongo' },
  message: 'the server exposes no tool',
};

const states: Record<string, ServerState> = { mongo: 'failed' };
const stateOf = (name: string) => states[name];

test('nothing is new on the first reading', () => {
  expect(newProblems(undefined, [failed])).toEqual([]);
});

test('a Problem absent from the previous reading is new, by its key', () => {
  const previous = new Set([problemKey(shortSecret)]);
  expect(newProblems(previous, [shortSecret, failed])).toEqual([failed]);
});

test('a Problem that goes away is not news', () => {
  const previous = new Set([problemKey(shortSecret), problemKey(failed)]);
  expect(newProblems(previous, [shortSecret])).toEqual([]);
});

test('an entry Problem that holds the server down shows its state', () => {
  expect(stateShown(failed, stateOf)).toBe('failed');
  expect(stateShown(discovery, stateOf)).toBeUndefined();
  expect(stateShown(shortSecret, stateOf)).toBeUndefined();
  expect(
    stateShown(
      { ...failed, carrier: { kind: 'entry', name: 'gone' } },
      stateOf,
    ),
  ).toBeUndefined();
});

test('one new Problem reads with its carrier and the state it holds', () => {
  expect(announcement([failed], stateOf)).toBe(
    'Nouveau problème : mongo, en échec',
  );
});

test('several new Problems read in one message', () => {
  expect(announcement([failed, shortSecret], stateOf)).toBe(
    '2 nouveaux problèmes : mongo, en échec ; Secret db/pin, ce Secret est très court : il est masqué, mais une valeur courte peut apparaître par hasard dans un journal, le masquage n’est donc pas fiable',
  );
});

test('no new Problem, no message', () => {
  expect(announcement([], stateOf)).toBe('');
});
