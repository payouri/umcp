import { describe, expect, test } from 'bun:test';
import {
  ConfigSchema,
  EMPTY_CONFIG_TEXT,
  SERVER_NAME_PATTERN,
  ServerEntrySchema,
} from './schema.ts';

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

  test('refuses an entry without a command', () => {
    expect(ServerEntrySchema.safeParse({ args: [] }).success).toBe(false);
  });
});

describe('SERVER_NAME_PATTERN', () => {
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
