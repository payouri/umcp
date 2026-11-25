import { describe, expect, test } from 'bun:test';
import { UsageError } from '../usage.ts';
import { modules, parseModulesArgs } from './modules.ts';

describe('parseModulesArgs', () => {
  test('reads the module name', () => {
    expect(parseModulesArgs(['fs'])).toEqual({ module: 'fs' });
  });

  test('needs exactly one module', () => {
    expect(() => parseModulesArgs([])).toThrow(UsageError);
    expect(() => parseModulesArgs(['fs', 'other'])).toThrow(UsageError);
  });
});

describe('modules', () => {
  test('an unknown module is a usage error', async () => {
    const error = await modules(['nope'], {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UsageError);
  });

  test('a module without its variables is a usage error naming them', async () => {
    const error = await modules(['fs'], { FS_BASE_URL: 'http://x' }).catch(
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(UsageError);
    expect((error as UsageError).message).toContain('FS_API_KEY');
  });
});
