import { describe, expect, test } from 'bun:test';
import { UsageError } from '../usage.ts';
import { parseModulesArgs } from './modules.ts';

describe('parseModulesArgs', () => {
  test('reads the module name', () => {
    expect(parseModulesArgs(['fs'])).toEqual({ module: 'fs' });
  });

  test('needs exactly one module', () => {
    expect(() => parseModulesArgs([])).toThrow(UsageError);
    expect(() => parseModulesArgs(['fs', 'other'])).toThrow(UsageError);
  });
});
