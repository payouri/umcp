import { describe, expect, test } from 'bun:test';
import { exposedName } from './exposed-name.ts';

describe('exposedName', () => {
  test.each([
    ['mongo', 'find', 'mongo_find'],
    ['mongo-write', 'insert-many', 'mongo-write_insert-many'],
    ['heroku', 'list_apps', 'heroku_list_apps'],
  ])('%s + %s', (entry, tool, expected) => {
    expect(exposedName(entry, tool)).toBe(expected);
  });

  test('does not prefix twice', () => {
    expect(exposedName('fs', 'fs_list_directory')).toBe('fs_list_directory');
  });

  test('tests the prefix on the original name, before the replacement', () => {
    // "fs.list" does not start with "fs_" even though it sanitizes to "fs_list".
    expect(exposedName('fs', 'fs.list')).toBe('fs_fs_list');
  });

  test('replaces characters outside [A-Za-z0-9_-] with _', () => {
    expect(exposedName('admin', 'tools.list')).toBe('admin_tools_list');
    expect(exposedName('x', 'a b/c')).toBe('x_a_b_c');
  });

  test('a prefix match needs the underscore', () => {
    expect(exposedName('fs', 'fsck')).toBe('fs_fsck');
  });
});
