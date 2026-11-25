import { describe, expect, test } from 'bun:test';
import { homedir, tmpdir } from 'node:os';
import { assertTestHome } from './check-test-home.ts';

describe('assertTestHome', () => {
  test('passes when HOME is the temporary one tools/test-home.sh made', () => {
    expect(() =>
      assertTestHome('/tmp/umcp-test-home-x', '/tmp/umcp-test-home-x'),
    ).not.toThrow();
  });

  test('fails outside tools/test-home.sh', () => {
    expect(() => assertTestHome('/home/me', undefined)).toThrow(
      'tools/test-home.sh',
    );
    expect(() => assertTestHome('/home/me', '')).toThrow('/home/me');
  });

  test('fails when HOME is not the one the script made', () => {
    expect(() => assertTestHome('/home/me', '/tmp/umcp-test-home-x')).toThrow(
      '/home/me',
    );
  });
});

test('this run has a temporary HOME', () => {
  expect(homedir().startsWith(tmpdir())).toBe(true);
});
