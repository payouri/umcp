import { expect, test } from 'bun:test';
import { StateServerSchema } from '@umcp/contracts';
import {
  changeCount,
  draftChanges,
  editDraft,
  overLimit,
  putRequest,
  startDraft,
} from './profile-draft.ts';
import {
  inSelection,
  memberTools,
  setListed,
  setMode,
} from './profiles-model.ts';

const saved = {
  servers: ['echo'],
  hide: ['mongo_a'],
  only: { echo: ['echo_b'] },
  instructions: undefined,
};
const fresh = () => startDraft('abc', saved);

test('a draft that was not touched counts for nothing', () => {
  expect(draftChanges(fresh(), {})).toBe(0);
  expect(draftChanges(undefined, {})).toBe(0);
});

test('each server, tool and instructions change counts once', () => {
  let draft = editDraft(fresh(), { servers: ['echo', 'mongo'] });
  draft = editDraft(draft, { hide: ['mongo_a', 'mongo_c'] });
  draft = editDraft(draft, { instructions: 'x' });
  expect(draftChanges(draft, {})).toBe(3);
});

test('a switch put back in its saved state stops counting, in any order', () => {
  const hidden = setListed(saved.hide, ['mongo_c'], true);
  expect(
    changeCount(saved, editDraft(fresh(), { hide: hidden }).value, {}),
  ).toBe(1);
  const back = setListed(hidden, ['mongo_c'], false);
  expect(draftChanges(editDraft(fresh(), { hide: back }), {})).toBe(0);
  expect(
    draftChanges(
      editDraft(fresh(), { servers: ['echo'], hide: ['mongo_a'] }),
      {},
    ),
  ).toBe(0);
});

test('a tool listed in the Selection counts when it is added or lost', () => {
  expect(
    draftChanges(
      editDraft(fresh(), { only: { echo: ['echo_b', 'echo_c'] } }),
      {},
    ),
  ).toBe(1);
  expect(draftChanges(editDraft(fresh(), { only: {} }), {})).toBe(1);
});

test('an empty Selection put in or out counts as a change', () => {
  const base = startDraft('abc', { ...saved, only: { echo: [] } });
  expect(draftChanges(editDraft(base, { only: {} }), {})).toBe(1);
  expect(
    draftChanges(
      editDraft(fresh(), { only: { echo: ['echo_b'], mongo: [] } }),
      {},
    ),
  ).toBe(1);
  expect(draftChanges(editDraft(base, { only: { echo: [] } }), {})).toBe(0);
});

test('a server is in Selection when `only` has its key, even empty', () => {
  expect(inSelection({ hide: [], only: { echo: [] } }, 'echo')).toBe(true);
  expect(inSelection({ hide: [], only: { echo: [] } }, 'mongo')).toBe(false);
});

test('empty instructions are the saved absence of instructions', () => {
  expect(draftChanges(editDraft(fresh(), { instructions: '' }), {})).toBe(0);
});

test('an unchecked server keeps its Selection in the draft until the PUT, so checking it back restores it', () => {
  const unchecked = editDraft(fresh(), { servers: [] });
  expect(draftChanges(unchecked, {})).toBe(1);
  expect(putRequest(unchecked).body.only).toEqual({});
  const back = editDraft(unchecked, { servers: ['echo'] });
  expect(draftChanges(back, {})).toBe(0);
  expect(putRequest(back).body.only).toEqual(saved.only);
});

test('the PUT leaves out a new hide line of a server in Selection, which the Gateway refuses', () => {
  const draft = editDraft(fresh(), { hide: ['mongo_a', 'echo_x'] });
  expect(putRequest(draft).body.hide).toEqual(['mongo_a']);
  const unchecked = editDraft(draft, { servers: [] });
  expect(putRequest(unchecked).body.hide).toEqual(['mongo_a', 'echo_x']);
});

test('the PUT writes back a hide line the Profile already held on a server in Selection', () => {
  const held = startDraft('abc', { ...saved, hide: ['mongo_a', 'echo_x'] });
  expect(putRequest(editDraft(held, { instructions: 'x' })).body.hide).toEqual([
    'mongo_a',
    'echo_x',
  ]);
  // Held while echo was in Masque: written under a Selection, it is new.
  const masked = startDraft('abc', { ...saved, only: {}, hide: ['echo_x'] });
  expect(
    putRequest(editDraft(masked, { only: { echo: [] } })).body.hide,
  ).toEqual([]);
});

const echoServers = {
  echo: StateServerSchema.parse({
    state: 'sleeping',
    last_error_seq: 0,
    calls: [],
    snapshot: {
      at: '2026-11-28T10:00:00.000Z',
      tools: [{ name: 'a' }, { name: 'b' }, { name: 'c' }],
    },
  }),
};
const echoEntries = memberTools(['echo'], echoServers)[0]?.tools ?? [];
const masque = {
  servers: ['echo'],
  hide: ['echo_b', 'mongo_x'],
  only: {},
  instructions: undefined,
};

test('switching a server between the modes counts once, whatever the size of its lists', () => {
  const base = startDraft('abc', masque);
  const there = editDraft(
    base,
    setMode(masque, 'echo', echoEntries, 'selection', masque),
  );
  expect(there.value.only).toEqual({ echo: ['echo_a', 'echo_c'] });
  expect(draftChanges(there, echoServers)).toBe(1);
  // Each tool whose visibility then changes counts on top of the switch.
  const narrowed = editDraft(there, { only: { echo: ['echo_a'] } });
  expect(draftChanges(narrowed, echoServers)).toBe(2);
  const back = editDraft(
    there,
    setMode(there.value, 'echo', echoEntries, 'mask', masque),
  );
  expect(back.value.only).toEqual({});
  expect(back.value.hide.toSorted()).toEqual(masque.hide.toSorted());
  expect(draftChanges(back, echoServers)).toBe(0);
});

test('a Selection switched back to Masque counts once too', () => {
  const base = startDraft('abc', saved);
  const mask = editDraft(
    base,
    setMode(saved, 'echo', echoEntries, 'mask', saved),
  );
  expect(mask.value.hide).toEqual(['mongo_a', 'echo_a', 'echo_c']);
  expect(draftChanges(mask, echoServers)).toBe(1);
});

test('the PUT carries the whole Profile and the ETag the draft started from', () => {
  const draft = editDraft(fresh(), { servers: ['echo', 'mongo'] });
  expect(putRequest(draft)).toEqual({
    etag: 'abc',
    body: { servers: ['echo', 'mongo'], hide: ['mongo_a'], only: saved.only },
  });
  const text = putRequest(editDraft(fresh(), { instructions: 'Consigne' }));
  expect(text.body.instructions).toBe('Consigne');
  expect(
    putRequest(editDraft(fresh(), { instructions: '' })).body,
  ).not.toHaveProperty('instructions');
});

test('a text over 4096 characters blocks the save, unless the Profile already holds it', () => {
  const long = 'x'.repeat(4097);
  expect(overLimit(editDraft(fresh(), { instructions: long }))).toBe(true);
  expect(
    overLimit(editDraft(fresh(), { instructions: 'x'.repeat(4096) })),
  ).toBe(false);
  const held = startDraft('abc', { ...saved, instructions: long });
  expect(overLimit(editDraft(held, { hide: [] }))).toBe(false);
  expect(overLimit(editDraft(held, { instructions: `${long}y` }))).toBe(true);
});
