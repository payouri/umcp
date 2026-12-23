import { describe, expect, test } from 'bun:test';
import { type ParsedConfig, parseConfig } from './parse.ts';

function parsed(value: unknown): ParsedConfig {
  const result = parseConfig(JSON.stringify(value));
  if (!result.ok) throw new Error(result.error.message);
  return result.config;
}

const codes = (config: ParsedConfig) =>
  config.problems.map((problem) => problem.code);

describe('file errors', () => {
  test('unreadable JSONC gives the line and the column', () => {
    const result = parseConfig('{\n  "a": 1,\n  "b" 2\n}');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.line).toBe(3);
      expect(result.error.column).toBe(7);
    }
  });

  test.each([
    ['a root that is not an object', '[]'],
    ['mcpServers that is not an object', '{ "mcpServers": [] }'],
    ['a Profile named all', '{ "profiles": { "all": [] } }'],
  ])('%s is an error of the file', (_name, text) => {
    const result = parseConfig(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.line).toBe(1);
  });

  test('the error points at the offending key', () => {
    const result = parseConfig('{\n  "profiles": {\n    "all": []\n  }\n}');
    if (result.ok) throw new Error('expected an error');
    expect(result.error.line).toBe(3);
  });
});

describe('unknown keys', () => {
  test('are ignored with a warning, at every level', () => {
    const config = parsed({
      future: 1,
      settings: { logLevl: 'debug' },
      defaultProfile: { name: 'all', enabled: true, extra: 1 },
      defaultVersions: { cargo: {} },
      mcpServers: { a: { command: 'x', surprise: true } },
    });
    expect(config.problems.map((p) => [p.code, p.severity, p.carrier])).toEqual(
      [
        ['unknown_key', 'warning', { kind: 'config' }],
        ['unknown_key', 'warning', { kind: 'config' }],
        ['unknown_key', 'warning', { kind: 'config' }],
        ['unknown_key', 'warning', { kind: 'config' }],
        ['unknown_key', 'warning', { kind: 'entry', name: 'a' }],
      ],
    );
    expect(config.servers).toHaveLength(1);
  });

  test('the keys Claude Code knows raise nothing', () => {
    const config = parsed({
      mcpServers: {
        a: {
          type: 'stdio',
          command: 'x',
          timeout: 5,
          alwaysLoad: true,
          bareElicitationCapability: false,
        },
      },
    });
    expect(config.problems).toEqual([]);
  });
});

describe('settings', () => {
  test('a bad setting takes its default, the others stay', () => {
    const config = parsed({
      settings: { idleTimeout: 'soon', openapi: true, logLevel: 'debug' },
    });
    expect(config.settings).toEqual({
      idleTimeout: '10m',
      openapi: true,
      logLevel: 'debug',
      gatewayMemoryMax: '1G',
    });
    expect(codes(config)).toEqual(['setting_discarded']);
  });

  test('a refused gatewayMemoryMax takes 1G and counts as not set', () => {
    const config = parsed({ settings: { gatewayMemoryMax: '255M' } });
    expect(config.settings.gatewayMemoryMax).toBe('1G');
    expect(config.gatewayMemoryMax).toBeUndefined();
    expect(codes(config)).toEqual(['setting_discarded']);
    expect(config.problems[0]?.message).toContain('at least 256M');
  });

  test('gatewayMemoryMax is reported only when the file sets it', () => {
    expect(parsed({}).gatewayMemoryMax).toBeUndefined();
    expect(
      parsed({ settings: { gatewayMemoryMax: '2G' } }).gatewayMemoryMax,
    ).toBe('2G');
  });

  test('settings that is not an object takes every default', () => {
    const config = parsed({ settings: 3 });
    expect(config.settings.idleTimeout).toBe('10m');
    expect(codes(config)).toEqual(['setting_discarded']);
  });

  test('logLevel is reported only when the file sets it', () => {
    expect(parsed({}).logLevel).toBeUndefined();
    expect(parsed({ settings: { logLevel: 'warn' } }).logLevel).toBe('warn');
  });

  test('an entry follows settings.idleTimeout unless it sets its own', () => {
    const config = parsed({
      settings: { idleTimeout: 'never' },
      mcpServers: {
        a: { command: 'x' },
        b: { command: 'x', idleTimeout: '1m' },
      },
    });
    expect(config.servers.map((s) => s.idleTimeoutMs)).toEqual([
      'never',
      60_000,
    ]);
  });

  test('idleTimeout: 10 minutes, the settings value, or the entry value', () => {
    const config = parsed({
      settings: { idleTimeout: '2m' },
      mcpServers: {
        inherits: { command: 'a' },
        own: { command: 'a', idleTimeout: '30s' },
        forever: { command: 'a', idleTimeout: 'never' },
      },
    });
    expect(config.servers.map((s) => s.idleTimeoutMs)).toEqual([
      120_000,
      30_000,
      'never',
    ]);
    expect(
      parsed({ mcpServers: { a: { command: 'a' } } }).servers[0]?.idleTimeoutMs,
    ).toBe(600_000);
  });

  test('a bad settings.idleTimeout falls back to 10 minutes with a Problem', () => {
    const config = parsed({
      settings: { idleTimeout: 'soon' },
      mcpServers: { a: { command: 'a' } },
    });
    expect(config.servers[0]?.idleTimeoutMs).toBe(600_000);
    expect(codes(config)).toEqual(['setting_discarded']);
  });
});

describe('profiles', () => {
  test('an invalid Profile is dropped alone', () => {
    const config = parsed({
      profiles: { ok: ['a'], Bad_Name: ['a'], notalist: 'a', mixed: ['a', 1] },
    });
    expect(config.profiles).toEqual({
      ok: { servers: ['a'], hide: [], only: {} },
    });
    expect(config.problems.map((p) => [p.code, p.carrier])).toEqual([
      ['profile_discarded', { kind: 'profile', name: 'Bad_Name' }],
      ['profile_discarded', { kind: 'profile', name: 'notalist' }],
      ['profile_discarded', { kind: 'profile', name: 'mixed' }],
    ]);
  });

  test('a duplicate written by hand is removed', () => {
    expect(parsed({ profiles: { p: ['a', 'b', 'a'] } }).profiles).toEqual({
      p: { servers: ['a', 'b'], hide: [], only: {} },
    });
  });

  test('the object form carries servers and a mask, deduplicated', () => {
    const config = parsed({
      profiles: {
        p: { servers: ['a', 'a'], hide: ['a_x', 'a_x'], only: {} },
        q: { servers: ['a'] },
      },
    });
    expect(config.profiles).toEqual({
      p: { servers: ['a'], hide: ['a_x'], only: {} },
      q: { servers: ['a'], hide: [], only: {} },
    });
    expect(config.problems).toEqual([]);
  });

  test('an object Profile with a bad shape is dropped, an unknown key is ignored', () => {
    const config = parsed({
      profiles: {
        nohide: { hide: ['a_x'] },
        badhide: { servers: ['a'], hide: 'a_x' },
        extra: { servers: ['a'], whatever: 'hi' },
        badinstr: { servers: ['a'], instructions: 3 },
      },
    });
    expect(Object.keys(config.profiles)).toEqual(['extra']);
    expect(config.problems.map((p) => [p.code, p.carrier])).toEqual([
      ['profile_discarded', { kind: 'profile', name: 'nohide' }],
      ['profile_discarded', { kind: 'profile', name: 'badhide' }],
      ['unknown_key', { kind: 'profile', name: 'extra' }],
      ['profile_discarded', { kind: 'profile', name: 'badinstr' }],
    ]);
  });

  test('the Selection is read by server, deduplicated, and absent means none', () => {
    const config = parsed({
      profiles: {
        p: { servers: ['a', 'b'], only: { a: ['a_x', 'a_x', 'a_y'] } },
        q: { servers: ['a'] },
      },
    });
    expect(config.profiles.p?.only).toEqual({ a: ['a_x', 'a_y'] });
    expect(config.profiles.q?.only).toEqual({});
    expect(config.problems).toEqual([]);
  });

  test('a Selection on a server that is not a member is not read', () => {
    const config = parsed({
      profiles: { p: { servers: ['a'], only: { a: ['a_x'], b: ['b_y'] } } },
    });
    expect(config.profiles.p?.only).toEqual({ a: ['a_x'] });
  });

  test('a Selection that is not a record of lists drops the Profile', () => {
    const config = parsed({
      profiles: {
        a: { servers: ['a'], only: ['a_x'] },
        b: { servers: ['a'], only: { a: 'a_x' } },
      },
    });
    expect(Object.keys(config.profiles)).toEqual([]);
  });

  test('an empty Profile is valid, with no Problem', () => {
    const config = parsed({ profiles: { p: [] } });
    expect(config.profiles).toEqual({ p: { servers: [], hide: [], only: {} } });
    expect(config.problems).toEqual([]);
  });
});

describe('defaultProfile', () => {
  test('a well-formed one is kept, `all` included', () => {
    expect(
      parsed({ defaultProfile: { name: 'all', enabled: false } })
        .defaultProfile,
    ).toEqual({ name: 'all', enabled: false });
  });

  test('a malformed one is treated as absent', () => {
    const config = parsed({ defaultProfile: { name: 'x' } });
    expect(config.defaultProfile).toBeUndefined();
    expect(codes(config)).toEqual(['default_profile_discarded']);
  });

  test('an unknown name is a warning, the value stays', () => {
    const config = parsed({
      profiles: { known: [] },
      defaultProfile: { name: 'ghost', enabled: true },
    });
    expect(config.defaultProfile?.name).toBe('ghost');
    expect(codes(config)).toEqual(['default_profile_unknown']);
  });
});

describe('defaultVersions', () => {
  test('a line that is not exact is dropped, the others stay', () => {
    const config = parsed({
      defaultVersions: {
        npm: { good: '3.2.2', ranged: '^3', tagged: 'latest', num: 3 },
        pypi: 'oops',
      },
    });
    expect(config.defaultVersions).toEqual({
      npm: { good: '3.2.2' },
      pypi: {},
      docker: {},
    });
    expect(codes(config)).toEqual([
      'default_versions_discarded',
      'default_versions_discarded',
      'default_versions_discarded',
      'default_versions_discarded',
    ]);
  });
});

describe('entries', () => {
  test('an invalid entry is invalid alone, with its reason and a Problem', () => {
    const config = parsed({
      mcpServers: {
        Bad_Name: { command: 'a' },
        remote: { type: 'http', command: 'a' },
        nocommand: {},
        notanobject: 3,
        good: { command: 'a' },
        off: { command: 'a', disabled: true },
      },
    });
    expect(config.entries.map((e) => [e.name, e.state])).toEqual([
      ['Bad_Name', 'invalid'],
      ['remote', 'invalid'],
      ['nocommand', 'invalid'],
      ['notanobject', 'invalid'],
      ['good', 'enabled'],
      ['off', 'disabled'],
    ]);
    expect(config.servers.map((s) => s.name)).toEqual(['good']);
    const invalid = config.problems.filter((p) => p.code === 'entry_invalid');
    expect(invalid).toHaveLength(4);
    expect(invalid.every((p) => p.severity === 'error')).toBe(true);
    expect(invalid[0]?.message).toContain('name must match');
  });

  test.each(['0s', '0ms', '600h', '1000h'])(
    'an entry whose timeout %s would fire at once is invalid',
    (value) => {
      const config = parsed({
        mcpServers: { a: { command: 'x', callTimeout: value } },
      });
      expect(config.servers).toEqual([]);
      expect(codes(config)).toEqual(['entry_invalid']);
    },
  );

  test('a bad memoryMax invalidates its entry alone', () => {
    const config = parsed({
      mcpServers: {
        a: { command: 'x', memoryMax: '1.5G' },
        b: { command: 'x', memoryMax: '1G' },
      },
    });
    expect(config.servers.map((s) => s.name)).toEqual(['b']);
  });

  test('confirmTools is deduplicated, and absent when it lists nothing', () => {
    const config = parsed({
      mcpServers: {
        a: { command: 'x', confirmTools: ['drop', 'delete', 'drop'] },
        b: { command: 'y' },
      },
    });
    expect(config.servers.map((s) => s.confirmTools)).toEqual([
      ['drop', 'delete'],
      undefined,
    ]);
  });

  test('a confirmTools that is not a list of names invalidates its entry alone', () => {
    const config = parsed({
      mcpServers: {
        a: { command: 'x', confirmTools: 'drop' },
        b: { command: 'x', confirmTools: [''] },
        c: { command: 'x', confirmTools: [] },
      },
    });
    expect(config.servers.map((s) => s.name)).toEqual(['c']);
  });

  test('converts durations and applies the defaults', () => {
    const config = parsed({
      mcpServers: {
        a: { command: 'x', startupTimeout: '2h' },
        b: { command: 'y' },
      },
    });
    expect(
      config.servers.map((s) => [s.startupTimeoutMs, s.callTimeoutMs]),
    ).toEqual([
      [7_200_000, 300_000],
      [60_000, 300_000],
    ]);
  });
});

describe('secret references', () => {
  test('a whole reference in env, flat or in an object, keeps the entry valid and stays a reference', () => {
    const config = parsed({
      mcpServers: {
        a: {
          command: 'x',
          env: {
            KEY: `\${secret:a/KEY}`,
            MDB: { dev: `\${secret:mongo/dev}` },
          },
        },
      },
    });
    expect(config.entries[0]?.state).toBe('enabled');
    expect(config.servers[0]?.env).toEqual({
      KEY: `\${secret:a/KEY}`,
      MDB: { dev: `\${secret:mongo/dev}` },
    });
  });

  test.each([
    ['command', { command: `\${secret:a}` }],
    ['args', { command: 'x', args: [`--key=\${secret:a}`] }],
    [
      'the middle of an env value',
      { command: 'x', env: { K: `p-\${secret:a}` } },
    ],
    [
      'an env reference with an invalid name',
      { command: 'x', env: { K: `\${secret:a b}` } },
    ],
    [`a \${VAR} in env`, { command: 'x', env: { K: `\${HOME}` } }],
    [
      `a \${VAR:-default} in an env object`,
      { command: 'x', env: { K: { a: `\${HOME:-/tmp}` } } },
    ],
  ])('a reference in %s makes the entry invalid', (_where, entry) => {
    const config = parsed({ mcpServers: { a: entry } });
    expect(config.entries[0]?.state).toBe('invalid');
    expect(config.servers).toEqual([]);
    expect(codes(config)).toEqual(['entry_invalid']);
  });
});

describe('npx versions', () => {
  const entry = (args: string[]) =>
    parsed({ mcpServers: { a: { command: 'npx', args } } });

  test.each([
    ['@^3', ['-y', 'pkg@^3']],
    ['@next', ['-y', 'pkg@next']],
    ['a range in -p', ['-p', 'pkg@~1.2.0', 'bin']],
  ])('%s makes the entry invalid', (_name, args) => {
    const config = entry(args);
    expect(config.servers).toEqual([]);
    const [outcome] = config.entries;
    expect(outcome?.state).toBe('invalid');
    expect(JSON.stringify(outcome)).toContain('exact version');
    expect(codes(config)).toEqual(['entry_invalid']);
  });

  test.each([
    ['an exact version', ['-y', 'pkg@1.2.3']],
    ['no version', ['-y', 'pkg']],
    ['latest', ['-y', 'pkg@latest']],
    ['a form that is not read', ['-y', '--no-install', 'pkg@^3']],
  ])('%s keeps the entry', (_name, args) => {
    expect(entry(args).servers).toHaveLength(1);
  });
});
