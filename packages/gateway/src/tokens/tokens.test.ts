import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openVault, type Vault } from '../vault/vault.ts';
import {
  createTokens,
  fingerprint,
  newTokenValue,
  TokenExistsError,
  type Tokens,
  TokensUnavailableError,
} from './tokens.ts';

let dir: string;
let vault: Vault;
let tokens: Tokens;
let clock: Date;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'umcp-tokens-'));
  vault = await openVault({
    path: join(dir, 'secrets.json'),
    key: new Uint8Array(32).fill(3),
  });
  clock = new Date('2026-01-01T00:00:00Z');
  tokens = createTokens({
    vault: () => vault,
    vaultError: () => undefined,
    now: () => clock,
  });
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('values', () => {
  test('each value is 256 random bits behind a prefix', () => {
    const [a, b] = [newTokenValue(), newTokenValue()];
    expect(a).not.toBe(b);
    expect(a).toMatch(/^umcp_[A-Za-z0-9_-]{43}$/);
  });

  test('the fingerprint is the hex SHA-256 of the value', () => {
    expect(fingerprint('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('tokens', () => {
  test('authenticate finds the name by fingerprint and notes the use', async () => {
    const { value } = await tokens.create('codex');
    expect(tokens.list()[0]?.last_used_at).toBeNull();

    clock = new Date('2026-01-02T00:00:00Z');
    expect(tokens.authenticate(value)).toBe('codex');
    expect(tokens.list()[0]?.last_used_at).toBe('2026-01-02T00:00:00.000Z');
  });

  test('an unknown value gives no name and notes no use', async () => {
    await tokens.create('codex');
    expect(tokens.authenticate('umcp_nope')).toBeUndefined();
    expect(tokens.authenticate('')).toBeUndefined();
    expect(tokens.list()[0]?.last_used_at).toBeNull();
  });

  test('the fingerprint itself is not a Jeton', async () => {
    const { value } = await tokens.create('codex');
    expect(tokens.authenticate(fingerprint(value))).toBeUndefined();
  });

  test('revoking forgets the Jeton and its last use', async () => {
    const { value } = await tokens.create('codex');
    tokens.authenticate(value);
    expect(await tokens.revoke('codex')).toBe(true);
    expect(tokens.authenticate(value)).toBeUndefined();
    expect(await tokens.revoke('codex')).toBe(false);

    const again = await tokens.create('codex');
    expect(tokens.list()[0]?.last_used_at).toBeNull();
    expect(again.value).not.toBe(value);
  });

  test('a taken name is refused', async () => {
    await tokens.create('codex');
    const outcome = await tokens.create('codex').catch((e: unknown) => e);
    expect(outcome).toBeInstanceOf(TokenExistsError);
  });

  test('without a Vault nothing authenticates and nothing is made', async () => {
    const closed = createTokens({
      vault: () => undefined,
      vaultError: () => 'the master key does not open it',
    });
    expect(closed.ready()).toBe(true);
    expect(closed.authenticate('umcp_x')).toBeUndefined();
    const outcome = await closed.create('codex').catch((e: unknown) => e);
    expect(outcome).toBeInstanceOf(TokensUnavailableError);
    expect(() => closed.list()).toThrow(TokensUnavailableError);
  });

  test('it is not ready before the Vault was tried', () => {
    expect(
      createTokens({
        vault: () => undefined,
        vaultError: () => undefined,
      }).ready(),
    ).toBe(false);
  });
});
