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
  test('readProfile and readProfiles read both forms of a Profile', () => {
    const text = `{ "profiles": {
      "a": ["x"],
      "o": { "servers": ["x"], "hide": ["x_drop"] },
      "s": { "servers": ["x"] },
      "bad": "x", "n": [1], "h": { "servers": ["x"], "hide": [1] }
    } }`;
    expect(readProfile(text, 'a')).toEqual({
      servers: ['x'],
      hide: [],
      only: {},
    });
    expect(readProfile(text, 'o')).toEqual({
      servers: ['x'],
      hide: ['x_drop'],
      only: {},
    });
    for (const name of ['bad', 'n', 'h']) {
      expect(readProfile(text, name)).toBeUndefined();
    }
    expect(Object.keys(readProfiles(text))).toEqual(['a', 'o', 's']);
  });

  test('readProfile drops a name listed twice, as parseConfig does', () => {
    const text = `{ "profiles": { "p": { "servers": ["a", "a", "b"], "hide": ["a_x", "a_x"] } } }`;
    expect(readProfile(text, 'p')).toEqual({
      servers: ['a', 'b'],
      hide: ['a_x'],
      only: {},
    });
  });

  test('the fingerprint of a Profile ignores the order, and counts the mask', () => {
    const profile = (
      servers: string[],
      hide: string[] = [],
      only: Record<string, string[]> = {},
    ) => ({ servers, hide, only });
    expect(profileFingerprint(profile(['a', 'b'], ['x', 'y']))).toBe(
      profileFingerprint(profile(['b', 'a'], ['y', 'x'])),
    );
    expect(profileFingerprint(profile(['a']))).not.toBe(
      profileFingerprint(profile(['a', 'b'])),
    );
    expect(profileFingerprint(profile(['a']))).not.toBe(
      profileFingerprint(profile(['a'], ['a_x'])),
    );
    expect(profileFingerprint(profile(['a'], [], { a: ['a_x', 'a_y'] }))).toBe(
      profileFingerprint(profile(['a'], [], { a: ['a_y', 'a_x'] })),
    );
    expect(profileFingerprint(profile(['a']))).not.toBe(
      profileFingerprint(profile(['a'], [], { a: ['a_x'] })),
    );
  });

  test('writeProfile writes the list form until the Profile hides something', () => {
    const plain = doc(
      writeProfile(FILE, 'work', { servers: ['a'], hide: [], only: {} }),
    );
    expect(plain.profiles).toMatchObject({ work: ['a'] });
    const masked = doc(
      writeProfile(FILE, 'work', { servers: ['a'], hide: ['a_x'], only: {} }),
    );
    expect(masked.profiles).toMatchObject({
      work: { servers: ['a'], hide: ['a_x'] },
    });
  });

  test('removeEntry drops the masks on the removed entry tools, in the object form too', () => {
    const text = `{ "profiles": { "p": { "servers": ["a", "b"], "hide": ["a_x", "b_y"] } },
      "mcpServers": { "a": { "command": "x" }, "b": { "command": "x" } } }`;
    expect(doc(removeEntry(text, 'a')).profiles).toEqual({
      p: { servers: ['b'], hide: ['b_y'] },
    });
    expect(doc(removeEntry(text, 'b')).profiles).toEqual({
      p: { servers: ['a'], hide: ['a_x'] },
    });
  });

  test('writeProfile writes a Selection as an object, and the list form returns without it', () => {
    const selecting = writeProfile(FILE, 'work', {
      servers: ['a'],
      hide: [],
      only: { a: ['a_x'] },
    });
    expect(doc(selecting).profiles).toMatchObject({
      work: { servers: ['a'], only: { a: ['a_x'] } },
    });
    const cleared = writeProfile(selecting, 'work', {
      servers: ['a'],
      hide: [],
      only: {},
    });
    expect(doc(cleared).profiles).toMatchObject({ work: ['a'] });
  });

  test('removeEntry drops the Selection of the removed entry', () => {
    const text = `{ "profiles": { "p": { "servers": ["a", "b"], "only": { "a": ["a_x"], "b": ["b_y"] } } },
      "mcpServers": { "a": { "command": "x" }, "b": { "command": "x" } } }`;
    expect(doc(removeEntry(text, 'a')).profiles).toEqual({
      p: { servers: ['b'], only: { b: ['b_y'] } },
    });
    expect(doc(removeEntry(removeEntry(text, 'a'), 'b')).profiles).toEqual({
      p: [],
    });
  });

  test('readProfile drops a hand-written duplicate, as parseConfig does', () => {
    const text = `{ "profiles": {
      "p": { "servers": ["a", "a"], "hide": ["a_x", "a_x", "a_y"] }
    } }`;
    expect(readProfile(text, 'p')).toEqual({
      servers: ['a'],
      hide: ['a_x', 'a_y'],
      only: {},
    });
  });

  test('removeEntry keeps the unknown keys and comments of an object Profile', () => {
    const text = `{ "profiles": { "p": { // review weekly
      "servers": ["a", "b"], "hide": ["a_x"], "note": "x" } },
      "mcpServers": { "a": { "command": "x" }, "b": { "command": "x" } } }`;
    const next = removeEntry(text, 'a');
    expect(next).toContain('// review weekly');
    expect(doc(next).profiles).toEqual({ p: { servers: ['b'], note: 'x' } });
  });

  test('writeProfile edits an object Profile in place', () => {
    const text = `{ "profiles": { "p": {
      // the members
      "servers": ["a"],
      "hide": ["a_x"], // masked
      "note": "x"
    } } }`;
    const next = writeProfile(text, 'p', {
      servers: ['a'],
      hide: ['a_y'],
      only: {},
      instructions: 'hi',
    });
    expect(next).toContain('// the members');
    expect(doc(next).profiles).toEqual({
      p: { servers: ['a'], hide: ['a_y'], note: 'x', instructions: 'hi' },
    });
  });

  test('writeProfile keeps the other comments, removeProfile drops one', () => {
    const next = writeProfile(FILE, 'work', {
      servers: ['a'],
      hide: [],
      only: {},
    });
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
