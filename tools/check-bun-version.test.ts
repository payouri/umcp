import { describe, expect, test } from 'bun:test';
import { assertBunVersion, pinnedBunVersion } from './check-bun-version.ts';

describe('pinnedBunVersion', () => {
  test('reads the version after bun@', () => {
    expect(pinnedBunVersion('bun@1.4.4')).toBe('1.4.4');
  });

  test('rejects another package manager', () => {
    expect(() => pinnedBunVersion('npm@10.0.0')).toThrow('packageManager');
  });
});

describe('assertBunVersion', () => {
  test('passes on the pinned version', () => {
    expect(() => assertBunVersion('1.4.4', '1.4.4')).not.toThrow();
  });

  test('fails on any other version', () => {
    expect(() => assertBunVersion('1.3.5', '1.4.4')).toThrow('1.3.5');
  });
});
