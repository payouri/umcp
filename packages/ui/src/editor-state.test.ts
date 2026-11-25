import { expect, test } from 'bun:test';
import {
  editJson,
  faultsOfBody,
  initialState,
  isLikelySecret,
  plan,
  setArgs,
  setDisabled,
  setField,
  showForm,
  showJson,
  tidy,
} from './editor-state.ts';

const fresh = () =>
  initialState({
    name: 'a',
    draft: { command: 'npx' },
    rows: [{ variable: 'API_KEY', value: 'v', secret: false, fill: false }],
    stored: true,
  });

test('only edited options are written, and an emptied one disappears', () => {
  let state = setField(fresh(), 'callTimeout', '2m');
  expect(state.draft).toEqual({ command: 'npx', callTimeout: '2m' });
  state = setField(state, 'callTimeout', '');
  expect(state.draft).toEqual({ command: 'npx' });
});

test('disabled is written as true and removed otherwise', () => {
  const on = setDisabled(fresh(), true);
  expect(on.draft).toEqual({ command: 'npx', disabled: true });
  expect(setDisabled(on, false).draft).toEqual({ command: 'npx' });
});

test('the args box keeps its blank lines while typing and drops them on save', () => {
  const state = setArgs(fresh(), '-y\n');
  expect(state.draft.args).toEqual(['-y', '']);
  expect(tidy(state.draft).args).toEqual(['-y']);
  expect(tidy(setArgs(fresh(), '\n').draft)).toEqual({ command: 'npx' });
});

test('the JSON view follows typing, refuses env and blocks the way back while broken', () => {
  const json = showJson(fresh());
  const typed = editJson(json, '{"command":"uvx"}');
  expect(typed.draft).toEqual({ command: 'uvx' });
  const withEnv = editJson(json, '{"command":"x","env":{"A":"b"}}');
  expect(withEnv.jsonError).toContain('env');
  expect(withEnv.draft).toEqual({ command: 'npx' });
  expect(showForm(editJson(json, '{')).mode).toBe('json');
  expect(showForm(typed).mode).toBe('form');
  expect(plan(editJson(json, '{')).faults.some((f) => f.path === '')).toBe(
    true,
  );
});

test('a plaintext value from the file with a secret-like name is a likely secret until edited', () => {
  expect(fresh().env.map(isLikelySecret)).toEqual([true]);
});

test('faultsOfBody reads a 422 and drops the POST prefix', () => {
  expect(
    faultsOfBody({
      error: 'x',
      errors: [{ path: 'entry.command', message: 'm' }],
    }),
  ).toEqual([{ path: 'command', message: 'm' }]);
  expect(faultsOfBody('nope')).toEqual([]);
});
