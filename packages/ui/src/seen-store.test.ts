import { beforeEach, expect, test } from 'bun:test';
import { cursorsFor, readSeen, unseenCount, writeSeen } from './seen-store.ts';

beforeEach(() => localStorage.clear());

test('the cursor is written to localStorage and read back', () => {
  expect(readSeen()).toBeUndefined();
  writeSeen({ bootId: 'a', cursors: { echo: 3 } });
  expect(readSeen()).toEqual({ bootId: 'a', cursors: { echo: 3 } });
});

test.each([
  '{',
  '[]',
  'null',
  '{"bootId":1,"cursors":{}}',
  '{"bootId":"a","cursors":{"x":"y"}}',
])('a damaged value (%j) reads as nothing', (text) => {
  localStorage.setItem('umcp.seen', text);
  expect(readSeen()).toBeUndefined();
});

test('another boot id starts the cursors over', () => {
  const seen = { bootId: 'a', cursors: { echo: 3 } };
  expect(cursorsFor(seen, 'a')).toEqual({ echo: 3 });
  expect(cursorsFor(seen, 'b')).toEqual({});
  expect(cursorsFor(undefined, 'a')).toEqual({});
});

test('unseen is the distance to the last error, and all of them once the sequence went back', () => {
  expect(unseenCount(undefined, 4)).toBe(4);
  expect(unseenCount(3, 5)).toBe(2);
  expect(unseenCount(5, 5)).toBe(0);
  expect(unseenCount(9, 2)).toBe(2);
});
