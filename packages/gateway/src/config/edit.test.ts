import { describe, expect, test } from 'bun:test';
import { parse } from 'jsonc-parser';
import {
  addEntry,
  fingerprint,
  profileFingerprint,
  readEntry,
  readProfile,
  readProfiles,
  readTopLevel,
  removeEntry,
  removeProfile,
  replaceEntry,
  setDisabled,
  writeDefaultProfile,
  writeDefaultVersion,
  writeProfile,
  writeSetting,
} from './edit.ts';

const FILE = `{
  // the profiles
  "profiles": {
    "work": ["a", "b"], // keep me
    "solo": ["b"]
  },
  "mcpServers": {
    // server a
    "a": {
      "command": "node", // the runner
      "args": ["a.js"],
      "env": { "X": "1", /* y */ "Y": "2" }
    },
    // server b
    "b": { "command": "bun" }
  }
}
`;

describe('fingerprint', () => {
  test('ignores key order and formatting, follows the value', () => {
    expect(fingerprint({ b: 1, a: { d: 1, c: 2 } })).toBe(
      fingerprint({ a: { c: 2, d: 1 }, b: 1 }),
    );
    expect(fingerprint({ a: 1 })).not.toBe(fingerprint({ a: 2 }));
    expect(fingerprint({ a: 1 })).toMatch(/^[0-9a-f]{16}$/);
  });

  test('a hand reformatting of the entry keeps it', () => {
    const reformatted = FILE.replace(
      '"args": ["a.js"]',
      '"args": [\n "a.js"\n]',
    );
    expect(fingerprint(readEntry(reformatted, 'a'))).toBe(
      fingerprint(readEntry(FILE, 'a')),
    );
  });
});

describe('replaceEntry', () => {
  test('writes only the leaves that changed: other comments survive', () => {
    const next = replaceEntry(FILE, 'a', {
      command: 'node',
      args: ['a.js'],
      env: { X: '1', Y: '3' },
    });
    expect(next).toContain('// the runner');
    expect(next).toContain('// server a');
    expect(next).toContain('// server b');
    expect(next).toContain('// keep me');
    expect(readEntry(next, 'a')?.env).toEqual({ X: '1', Y: '3' });
  });

  test('removes a key that the new entry lacks, adds one it brings', () => {
    const next = replaceEntry(FILE, 'b', { command: 'bun', memoryMax: '1G' });
    expect(readEntry(next, 'b')).toEqual({ command: 'bun', memoryMax: '1G' });
    const dropped = replaceEntry(next, 'b', { command: 'bun' });
    expect(readEntry(dropped, 'b')).toEqual({ command: 'bun' });
  });

  test('an identical entry leaves the text as it was', () => {
    expect(
      replaceEntry(FILE, 'a', {
        command: 'node',
        args: ['a.js'],
        env: { X: '1', Y: '2' },
      }),
    ).toBe(FILE);
  });
});

describe('setDisabled', () => {
  test('disabling writes true, enabling removes the key', () => {
    const off = setDisabled(FILE, 'b', true);
    expect(readEntry(off, 'b')?.disabled).toBe(true);
    const on = setDisabled(off, 'b', false);
    expect(readEntry(on, 'b')).toEqual({ command: 'bun' });
    expect(on).not.toContain('false');
  });
});

describe('addEntry', () => {
  test('appends the entry, and creates mcpServers when it is missing', () => {
    const next = addEntry(FILE, 'c', { command: 'deno' });
    expect(readEntry(next, 'c')).toEqual({ command: 'deno' });
    expect(next).toContain('// server a');
    const fresh = addEntry('{}', 'c', { command: 'deno' });
    expect(parse(fresh)).toEqual({ mcpServers: { c: { command: 'deno' } } });
  });
});

describe('removeEntry', () => {
  test('removes the entry and its name from every Profile, keeping the rest', () => {
    const next = removeEntry(FILE, 'b');
    const root = parse(next) as {
      profiles: Record<string, string[]>;
      mcpServers: Record<string, unknown>;
    };
    expect(Object.keys(root.mcpServers)).toEqual(['a']);
    expect(root.profiles).toEqual({ work: ['a'], solo: [] });
    expect(next).toContain('// server a');
    expect(next).toContain('// the runner');
  });

  test('a file with no Profile is fine', () => {
    const next = removeEntry('{"mcpServers":{"a":{"command":"x"}}}', 'a');
    expect(parse(next)).toEqual({ mcpServers: {} });
  });
});

const doc = (text: string) => parse(text) as Record<string, unknown>;

describe('Profile and top-level edits', () => {
  test('readProfile and readProfiles read lists of names only', () => {
    const text = '{ "profiles": { "a": ["x"], "bad": "x", "n": [1] } }';
    expect(readProfile(text, 'a')).toEqual(['x']);
    expect(readProfile(text, 'bad')).toBeUndefined();
    expect(readProfile(text, 'n')).toBeUndefined();
    expect(readProfiles(text)).toEqual({ a: ['x'] });
  });

  test('the fingerprint of a Profile ignores the order', () => {
    expect(profileFingerprint(['a', 'b'])).toBe(profileFingerprint(['b', 'a']));
    expect(profileFingerprint(['a'])).not.toBe(profileFingerprint(['a', 'b']));
  });

  test('writeProfile keeps the other comments, removeProfile drops one', () => {
    const next = writeProfile(FILE, 'work', ['a']);
    expect(next).toContain('// the profiles');
    expect(doc(next).profiles).toEqual({ work: ['a'], solo: ['b'] });
    expect(doc(removeProfile(next, 'solo')).profiles).toEqual({
      work: ['a'],
    });
  });

  test('writeDefaultProfile and writeSetting create their object', () => {
    const withDefault = writeDefaultProfile(FILE, {
      name: 'work',
      enabled: true,
    });
    expect(doc(withDefault).defaultProfile).toEqual({
      name: 'work',
      enabled: true,
    });
    const set = writeSetting(
      writeSetting(FILE, 'openapi', true),
      'logLevel',
      'debug',
    );
    expect(doc(set).settings).toEqual({ openapi: true, logLevel: 'debug' });
    expect(readTopLevel(set, 'settings')).toEqual({
      openapi: true,
      logLevel: 'debug',
    });
  });

  test('writes one line of defaultVersions and leaves the others and the comments', () => {
    const text = `{
  // keep me
  "defaultVersions": { "npm": { "a": "1.0.0" } },
  "mcpServers": {}
}`;
    const edited = writeDefaultVersion(
      writeDefaultVersion(text, 'npm', '@s/b', '2.0.0'),
      'npm',
      'a',
      '1.1.0',
    );
    expect(edited).toContain('// keep me');
    expect(doc(edited).defaultVersions).toEqual({
      npm: { a: '1.1.0', '@s/b': '2.0.0' },
    });
  });

  test('creates defaultVersions in a Config that has none', () => {
    expect(
      doc(writeDefaultVersion('{ "mcpServers": {} }', 'npm', 'a', '1.0.0')),
    ).toEqual({ mcpServers: {}, defaultVersions: { npm: { a: '1.0.0' } } });
  });
});
