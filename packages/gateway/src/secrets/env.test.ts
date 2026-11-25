import { describe, expect, test } from 'bun:test';
import { missingSecrets, plaintextSecrets, resolveEnv } from './env.ts';

const vault = (values: Record<string, string>) => (name: string) =>
  values[name];

describe('resolveEnv', () => {
  test('replaces a whole reference and leaves other values alone', () => {
    const result = resolveEnv(
      { KEY: `\${secret:a}`, LANG: 'fr' },
      vault({ a: 'value-a' }),
    );
    expect(result).toEqual({
      ok: true,
      env: { KEY: 'value-a', LANG: 'fr' },
    });
  });

  test('serializes an object to JSON once its references are resolved', () => {
    const result = resolveEnv(
      { MDB: { dev: `\${secret:mongo/dev}`, local: 'mongodb://localhost' } },
      vault({ 'mongo/dev': 'mongodb://u:p@dev' }),
    );
    expect(result.ok && result.env.MDB).toBe(
      '{"dev":"mongodb://u:p@dev","local":"mongodb://localhost"}',
    );
  });

  test('an absent or empty Secret fails the whole resolution and is named once', () => {
    const env = {
      A: `\${secret:gone}`,
      B: { k: `\${secret:gone}`, j: `\${secret:blank}` },
      C: `\${secret:fine}`,
    };
    const lookup = vault({ blank: '', fine: 'x' });
    expect(resolveEnv(env, lookup)).toEqual({
      ok: false,
      missing: ['gone', 'blank'],
    });
    expect(missingSecrets(env, lookup)).toEqual(['gone', 'blank']);
  });
});

describe('plaintextSecrets', () => {
  test('flags a clear value under a secret-looking name, flat or in an object', () => {
    expect(
      plaintextSecrets('heroku', {
        HEROKU_API_KEY: 'hrku-123',
        MDB_MCP_CONNECTION_STRINGS: { dev: 'mongodb://x', 'a b': 'y' },
      }),
    ).toEqual([
      { variable: 'HEROKU_API_KEY', secret: 'heroku/HEROKU_API_KEY' },
      {
        variable: 'MDB_MCP_CONNECTION_STRINGS',
        key: 'dev',
        secret: 'heroku/MDB_MCP_CONNECTION_STRINGS/dev',
      },
      {
        variable: 'MDB_MCP_CONNECTION_STRINGS',
        key: 'a b',
        secret: 'heroku/MDB_MCP_CONNECTION_STRINGS/a-b',
      },
    ]);
  });

  test('ignores references, empty values and names that do not look secret', () => {
    expect(
      plaintextSecrets('x', {
        API_KEY: `\${secret:x/API_KEY}`,
        TOKEN: '',
        LANG: 'fr',
        DB: { uri: 'plain' },
      }),
    ).toEqual([]);
  });
});
