import { describe, expect, test } from 'bun:test';
import { UsageError } from '../usage.ts';
import { parseInstallArgs } from './install.ts';

describe('parseInstallArgs', () => {
  test('defaults', () => {
    expect(parseInstallArgs([])).toEqual({
      atBoot: false,
      tokenTo: 'settings',
      noClaude: false,
    });
  });

  test('reads every option', () => {
    expect(
      parseInstallArgs(['--at-boot', '--token-to', 'stdout', '--no-claude']),
    ).toEqual({ atBoot: true, tokenTo: 'stdout', noClaude: true });
  });

  test('rejects an unknown token target', () => {
    expect(() => parseInstallArgs(['--token-to', 'file'])).toThrow(UsageError);
  });
});
