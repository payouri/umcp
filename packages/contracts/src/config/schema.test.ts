import { describe, expect, test } from 'bun:test';
import {
  ConfigSchema,
  configJsonSchema,
  DefaultProfileSchema,
  DefaultVersionsSchema,
  EMPTY_CONFIG_TEXT,
  isExactVersion,
  SERVER_NAME_MAX_LENGTH,
  SERVER_NAME_PATTERN,
  ServerEntrySchema,
  SettingsSchema,
} from './schema.ts';

type JsonSchema = {
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: JsonSchema | boolean;
  items?: JsonSchema;
  description?: string;
  default?: unknown;
};

/** Every named field of the schema, with its path and whether it is optional. */
function fields(
  node: JsonSchema,
  path: string[] = [],
): Array<{ path: string; node: JsonSchema; optional: boolean }> {
  const out: Array<{ path: string; node: JsonSchema; optional: boolean }> = [];
  for (const [key, child] of Object.entries(node.properties ?? {})) {
    const here = [...path, key];
    out.push({
      path: here.join('.'),
      node: child,
      optional: !(node.required ?? []).includes(key),
    });
    out.push(...fields(child, here));
  }
  for (const child of [
    typeof node.additionalProperties === 'object' && node.additionalProperties,
    node.items,
  ]) {
    if (child) out.push(...fields(child, [...path, '*']));
  }
  return out;
}

describe('ConfigSchema', () => {
  test('accepts the file the Gateway writes when it is missing', () => {
    const parsed = ConfigSchema.parse(JSON.parse(EMPTY_CONFIG_TEXT));
    expect(parsed.mcpServers).toEqual({});
  });

  test('ignores unknown keys', () => {
    expect(ConfigSchema.parse({ future: 1 })).toEqual({});
  });

  test('refuses a root that is not an object', () => {
    expect(ConfigSchema.safeParse([]).success).toBe(false);
    expect(ConfigSchema.safeParse(null).success).toBe(false);
  });

  test('refuses mcpServers that is not an object', () => {
    expect(ConfigSchema.safeParse({ mcpServers: [] }).success).toBe(false);
  });

  test('covers the whole first level', () => {
    expect(Object.keys(ConfigSchema.shape).sort()).toEqual([
      '$schema',
      'defaultProfile',
      'defaultVersions',
      'mcpServers',
      'profiles',
      'settings',
    ]);
  });

  test('accepts a Profile as a list, or as an object with a mask', () => {
    const accepted = (profile: unknown) =>
      ConfigSchema.safeParse({ profiles: { p: profile } }).success;
    expect(accepted(['a'])).toBe(true);
    expect(accepted({ servers: ['a'] })).toBe(true);
    expect(accepted({ servers: ['a'], hide: ['a_drop'] })).toBe(true);
    expect(accepted({ hide: ['a_drop'] })).toBe(false);
    expect(accepted({ servers: ['a'], hide: 'a_drop' })).toBe(false);
  });

  test('the JSON Schema offers both forms of a Profile, mask documented', () => {
    const json = JSON.stringify(configJsonSchema());
    expect(json).toContain('"hide"');
    expect(json).toContain('mongo-write_drop-collection');
  });

  test('refuses a Profile named all', () => {
    expect(ConfigSchema.safeParse({ profiles: { all: [] } }).success).toBe(
      false,
    );
  });
});

describe('the schema documents itself', () => {
  const all = fields(configJsonSchema());

  test('walks every level', () => {
    const paths = all.map((field) => field.path);
    for (const expected of [
      'settings.idleTimeout',
      'settings.gatewayMemoryMax',
      'defaultProfile.name',
      'defaultVersions.npm',
      'mcpServers.*.memoryMax',
      'mcpServers.*.disabled',
    ]) {
      expect(paths).toContain(expected);
    }
  });

  test('every field has a description', () => {
    const missing = all
      .filter((field) => !field.node.description)
      .map((field) => field.path);
    expect(missing).toEqual([]);
  });

  test('every optional option declares its default, memoryMax and otel apart', () => {
    const missing = all
      .filter((field) => field.optional && field.node.default === undefined)
      .map((field) => field.path)
      // Absent means none: no memory limit, nothing exported.
      .filter(
        (path) => path !== 'mcpServers.*.memoryMax' && path !== 'settings.otel',
      );
    expect(missing).toEqual([]);
  });
});

describe('SettingsSchema', () => {
  test.each(['10m', '90s', 'never'])('accepts idleTimeout %s', (value) => {
    expect(SettingsSchema.safeParse({ idleTimeout: value }).success).toBe(true);
  });

  test.each(['never ', '1h30m', '10', 'Never'])(
    'refuses idleTimeout %s',
    (value) => {
      expect(SettingsSchema.safeParse({ idleTimeout: value }).success).toBe(
        false,
      );
    },
  );

  test.each(['256M', '1536M', '2G'])('accepts gatewayMemoryMax %s', (value) => {
    expect(SettingsSchema.safeParse({ gatewayMemoryMax: value }).success).toBe(
      true,
    );
  });

  test.each(['lots', '0', '255M', '1.5G', ''])(
    'refuses gatewayMemoryMax "%s" and says what to write',
    (value) => {
      const parsed = SettingsSchema.safeParse({ gatewayMemoryMax: value });
      expect(parsed.error?.issues.map((issue) => issue.message)).toEqual([
        'write a number followed by M or G, at least 256M, like 1536M or 2G',
      ]);
    },
  );

  test('refuses an openapi that is not a boolean', () => {
    expect(SettingsSchema.safeParse({ openapi: 'yes' }).success).toBe(false);
  });
});

describe('DefaultProfileSchema', () => {
  test('needs a name and a switch', () => {
    expect(DefaultProfileSchema.safeParse({ name: 'a' }).success).toBe(false);
    expect(
      DefaultProfileSchema.safeParse({ name: 'all', enabled: false }).success,
    ).toBe(true);
  });
});

describe('DefaultVersionsSchema', () => {
  test.each(['3.2.2', '1.0.0-rc.1', '1.2.3+build.5'])(
    'accepts %s for npm and PyPI',
    (version) => {
      expect(isExactVersion(version, 'npm')).toBe(true);
      expect(isExactVersion(version, 'pypi')).toBe(true);
    },
  );

  test.each(['2024.1', '1.2.3rc1'])('accepts %s for PyPI only', (version) => {
    expect(isExactVersion(version, 'pypi')).toBe(true);
    expect(isExactVersion(version, 'npm')).toBe(false);
  });

  test('an image is pinned by a sha256 digest, never by a tag', () => {
    const digest = `sha256:${'a'.repeat(64)}`;
    expect(isExactVersion(digest, 'docker')).toBe(true);
    expect(isExactVersion('latest', 'docker')).toBe(false);
    expect(isExactVersion('sha256:abc', 'docker')).toBe(false);
    expect(isExactVersion(digest, 'npm')).toBe(false);
    expect(
      DefaultVersionsSchema.safeParse({
        docker: { 'mcp/grafana:latest': digest },
      }).success,
    ).toBe(true);
    expect(
      DefaultVersionsSchema.safeParse({
        docker: { 'mcp/grafana:latest': 'latest' },
      }).success,
    ).toBe(false);
  });

  test('refuses an npm range written as 1.2 in the Config', () => {
    expect(
      DefaultVersionsSchema.safeParse({ npm: { pkg: '1.2' } }).success,
    ).toBe(false);
    expect(
      DefaultVersionsSchema.safeParse({ pypi: { pkg: '1.2' } }).success,
    ).toBe(true);
  });

  test.each(['^3', '~1.2.3', 'latest', 'next', '3.x', '>=1', '*', ''])(
    'refuses %s',
    (version) => {
      expect(
        DefaultVersionsSchema.safeParse({ npm: { pkg: version } }).success,
      ).toBe(false);
    },
  );
});

describe('memoryMax', () => {
  test.each(['512M', '1G', '2048', '64K'])('accepts %s', (value) => {
    expect(
      ServerEntrySchema.safeParse({ command: 'x', memoryMax: value }).success,
    ).toBe(true);
  });

  test.each(['0', '1.5G', '512MB', 'big', '-1M', '1g'])(
    'refuses %s',
    (value) => {
      expect(
        ServerEntrySchema.safeParse({ command: 'x', memoryMax: value }).success,
      ).toBe(false);
    },
  );
});

describe('idleTimeout of an entry', () => {
  test('accepts a Duration or never', () => {
    expect(
      ServerEntrySchema.safeParse({ command: 'x', idleTimeout: 'never' })
        .success,
    ).toBe(true);
    expect(
      ServerEntrySchema.safeParse({ command: 'x', idleTimeout: '30m' }).success,
    ).toBe(true);
    expect(
      ServerEntrySchema.safeParse({ command: 'x', idleTimeout: 'soon' })
        .success,
    ).toBe(false);
  });
});

describe('ServerEntrySchema', () => {
  test('accepts the mcpServers format with flat options', () => {
    const entry = ServerEntrySchema.parse({
      type: 'stdio',
      command: 'npx',
      args: ['-y', 'mongodb-mcp-server@3.2.2'],
      env: { A: 'b', MDB_MCP_CONNECTION_STRINGS: { dev: 'mongodb://x' } },
      callTimeout: '90s',
      timeout: 5,
    });
    expect(entry.command).toBe('npx');
  });

  test.each(['http', 'sse'])('refuses type %s', (type) => {
    expect(ServerEntrySchema.safeParse({ type, command: 'x' }).success).toBe(
      false,
    );
  });

  test.each(['60', '1h30m', 'soon'])('refuses the duration %s', (value) => {
    expect(
      ServerEntrySchema.safeParse({ command: 'x', callTimeout: value }).success,
    ).toBe(false);
  });

  test.each(['0s', '0ms', '597h', '1000h'])(
    'refuses the duration %s, which setTimeout would fire at once',
    (value) => {
      expect(
        ServerEntrySchema.safeParse({ command: 'x', startupTimeout: value })
          .success,
      ).toBe(false);
    },
  );

  test('accepts the largest timer value', () => {
    expect(
      ServerEntrySchema.safeParse({ command: 'x', callTimeout: '596h' })
        .success,
    ).toBe(true);
  });

  test.each(['10m', '1h', 'never'])('accepts idleTimeout %s', (value) => {
    expect(
      ServerEntrySchema.safeParse({ command: 'x', idleTimeout: value }).success,
    ).toBe(true);
  });

  test.each(['Never', '0s', 'soon', '10'])(
    'refuses idleTimeout %s',
    (value) => {
      expect(
        ServerEntrySchema.safeParse({ command: 'x', idleTimeout: value })
          .success,
      ).toBe(false);
    },
  );

  test('refuses an entry without a command', () => {
    expect(ServerEntrySchema.safeParse({ args: [] }).success).toBe(false);
  });
});

describe('SERVER_NAME_PATTERN', () => {
  test('stops at SERVER_NAME_MAX_LENGTH', () => {
    const longest = 'a'.repeat(SERVER_NAME_MAX_LENGTH);
    expect(SERVER_NAME_PATTERN.test(longest)).toBe(true);
    expect(SERVER_NAME_PATTERN.test(`${longest}a`)).toBe(false);
  });

  test.each(['mongo', 'mongo-write', 'a1'])('accepts %s', (name) => {
    expect(SERVER_NAME_PATTERN.test(name)).toBe(true);
  });

  test.each(['Mongo', 'mongo_write', '-x', '', 'a'.repeat(33)])(
    'refuses %s',
    (name) => {
      expect(SERVER_NAME_PATTERN.test(name)).toBe(false);
    },
  );
});
