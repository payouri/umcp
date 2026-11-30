import { expect, test } from 'bun:test';
import type { Resource } from './action.tsx';
import {
  loginResource,
  type ResourceKey,
  type SettingsLabel,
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

test('a label no action sets does not compile, and a plain string is no key', () => {
  const run = (resource: Resource<SettingsLabel>) => {
    resource.working('log-level');
    // @ts-expect-error a typo in a label silences the indicator
    resource.working('log-levl');
    // @ts-expect-error `run` takes the same labels as `working`
    void resource.run(async () => undefined, { label: 'log-levl' });
  };
  // @ts-expect-error a key comes from resource-keys.ts
  const typed: ResourceKey = 'login';
  expect(run).toBeInstanceOf(Function);
  expect(typed).toBe(loginResource);
});
