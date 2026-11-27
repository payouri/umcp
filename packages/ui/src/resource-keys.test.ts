import { expect, test } from 'bun:test';
import {
  secretResource,
  serverResource,
  tokenResource,
} from './resource-keys.ts';

test('a key is equal for the same subject and differs across kinds', () => {
  expect(secretResource('a')).toBe(secretResource('a'));
  expect(secretResource('a')).not.toBe(secretResource('b'));
  expect(
    new Set([secretResource('a'), tokenResource('a'), serverResource('a')])
      .size,
  ).toBe(3);
});
