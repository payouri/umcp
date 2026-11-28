import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fingerprint } from '@umcp/gateway';
import { createFakePlatform, type Platform } from '@umcp/platform';
import { CommandError, UsageError } from '../usage.ts';
import { parseTokenArgs, token } from './token.ts';

describe('parseTokenArgs', () => {
  test('reads the Jeton name', () => {
    expect(parseTokenArgs(['claude-code'])).toEqual({ name: 'claude-code' });
  });

  test('needs exactly one name', () => {
    expect(() => parseTokenArgs([])).toThrow(UsageError);
    expect(() => parseTokenArgs(['a', 'b'])).toThrow(UsageError);
  });
});

const failure = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

describe('token', () => {
  let data: string;
  let output: string;
  const print = (text: string) => {
    output += text;
  };
  // As in the container: the Vault under XDG_DATA_HOME, no install before.
  const run = (args: string[], platform: Platform = createFakePlatform()) =>
    token(args, { platform, env: { XDG_DATA_HOME: data }, print });
  const vaultFile = () => join(data, 'universal-mcp', 'secrets.json');

  beforeEach(async () => {
    data = await mkdtemp(join(tmpdir(), 'umcp-token-'));
    output = '';
  });
  afterEach(() => rm(data, { recursive: true, force: true }));

  test('makes the first Jeton of an empty Vault and prints it once', async () => {
    expect(await run(['claude-code'])).toBe(0);
    const value = /shown once: (umcp_\S+)/.exec(output)?.[1];
    expect(value).toBeDefined();
    const vault: unknown = JSON.parse(await readFile(vaultFile(), 'utf8'));
    expect(vault).toMatchObject({
      tokens: { 'claude-code': { hash: fingerprint(value ?? '') } },
    });
  });

  test('refuses a name the Vault already holds', async () => {
    await run(['claude-code']);
    const before = await readFile(vaultFile(), 'utf8');
    expect(await failure(run(['claude-code']))).toBeInstanceOf(CommandError);
    expect(await readFile(vaultFile(), 'utf8')).toBe(before);
  });

  test('says so when the key does not open the Vault', async () => {
    // A Vault copied from elsewhere: its Secret was encrypted by another key.
    const at = new Date(0).toISOString();
    await mkdir(dirname(vaultFile()), { recursive: true });
    await writeFile(
      vaultFile(),
      JSON.stringify({
        version: 1,
        secrets: {
          API_KEY: {
            iv: Buffer.alloc(12, 1).toString('base64'),
            value: Buffer.alloc(32, 2).toString('base64'),
            created_at: at,
            updated_at: at,
          },
        },
      }),
    );
    const error = await failure(run(['claude-code']));
    expect(error).toBeInstanceOf(CommandError);
    expect((error as CommandError).message).toContain('does not match');
  });
});
