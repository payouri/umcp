import { describe, expect, test } from 'bun:test';
import { parseUninstallArgs } from './uninstall.ts';

describe('parseUninstallArgs', () => {
  test('purge is off by default', () => {
    expect(parseUninstallArgs([])).toEqual({ purge: false });
    expect(parseUninstallArgs(['--purge'])).toEqual({ purge: true });
  });
});
