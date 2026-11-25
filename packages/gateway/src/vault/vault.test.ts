import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openVault, VaultUnreadableError } from './vault.ts';

const key = new Uint8Array(32).fill(9);
const otherKey = new Uint8Array(32).fill(10);

let dir: string;
let path: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'umcp-vault-'));
  path = join(dir, 'data', 'secrets.json');
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

test('a Secret survives a reopen, and the file is 0600', async () => {
  const vault = await openVault({ path, key });
  const { created } = await vault.set('heroku/KEY', 'sk-live-123');
  expect(created).toBe(true);
  expect((await stat(path)).mode & 0o777).toBe(0o600);

  const reopened = await openVault({ path, key });
  expect(reopened.get('heroku/KEY')).toBe('sk-live-123');
  expect(reopened.list().map((entry) => entry.name)).toEqual(['heroku/KEY']);
});

test('names are in clear in the file and values are not', async () => {
  const vault = await openVault({ path, key });
  await vault.set('mongo/main', 'mongodb://user:pa55word@host');
  const text = await readFile(path, 'utf8');
  expect(text).toContain('mongo/main');
  expect(text).not.toContain('pa55word');
  expect(text).not.toContain('mongodb://');
});

test('each value has its own random IV, even for the same text', async () => {
  const vault = await openVault({ path, key });
  await vault.set('a', 'same');
  await vault.set('b', 'same');
  const file = JSON.parse(await readFile(path, 'utf8')) as {
    secrets: Record<string, { iv: string; value: string }>;
  };
  expect(file.secrets.a?.iv).not.toBe(file.secrets.b?.iv);
  expect(file.secrets.a?.value).not.toBe(file.secrets.b?.value);
  expect(Buffer.from(file.secrets.a?.iv ?? '', 'base64')).toHaveLength(12);
});

test('replacing keeps the creation date and moves the modification date', async () => {
  let clock = new Date('2026-01-01T00:00:00Z');
  const vault = await openVault({ path, key, now: () => clock });
  await vault.set('a', 'one');
  clock = new Date('2026-02-01T00:00:00Z');
  const { entry, created } = await vault.set('a', 'two');
  expect(created).toBe(false);
  expect(entry.createdAt.toISOString()).toBe('2026-01-01T00:00:00.000Z');
  expect(entry.updatedAt.toISOString()).toBe('2026-02-01T00:00:00.000Z');
  expect(vault.get('a')).toBe('two');
});

test('a value moved under another name does not open: the name is associated data', async () => {
  const vault = await openVault({ path, key });
  await vault.set('a', 'secret-a');
  await vault.set('b', 'secret-b');
  const file = JSON.parse(await readFile(path, 'utf8')) as {
    secrets: Record<string, unknown>;
  };
  file.secrets.b = file.secrets.a;
  await writeFile(path, JSON.stringify(file));
  const error = await openVault({ path, key }).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(VaultUnreadableError);
});

test('another master key does not open the Vault, and nothing is overwritten', async () => {
  const vault = await openVault({ path, key });
  await vault.set('a', 'secret-a');
  const before = await readFile(path, 'utf8');
  const error = await openVault({ path, key: otherKey }).catch(
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(VaultUnreadableError);
  expect(await readFile(path, 'utf8')).toBe(before);
});

test('delete says whether the Secret existed', async () => {
  const vault = await openVault({ path, key });
  await vault.set('a', 'x');
  expect(await vault.delete('a')).toBe(true);
  expect(await vault.delete('a')).toBe(false);
  expect((await openVault({ path, key })).list()).toEqual([]);
});

test('an empty value is stored, and the other keys of the file are kept', async () => {
  const vault = await openVault({ path, key });
  await vault.set('a', '');
  const file = JSON.parse(await readFile(path, 'utf8')) as Record<
    string,
    unknown
  >;
  file.future = { claude: 'kept' };
  await writeFile(path, JSON.stringify(file));
  const reopened = await openVault({ path, key });
  expect(reopened.get('a')).toBe('');
  await reopened.set('b', 'y');
  const after = JSON.parse(await readFile(path, 'utf8')) as Record<
    string,
    unknown
  >;
  expect(after.future).toEqual({ claude: 'kept' });
});

test('a Jeton fingerprint survives a reopen, next to the Secrets', async () => {
  const vault = await openVault({ path, key });
  await vault.set('a', 'one');
  const token = await vault.addToken('codex', 'abc123');
  expect(token?.name).toBe('codex');
  expect(await vault.addToken('codex', 'other')).toBeUndefined();

  const reopened = await openVault({ path, key });
  expect(reopened.tokens().map(({ name, hash }) => [name, hash])).toEqual([
    ['codex', 'abc123'],
  ]);
  expect(reopened.get('a')).toBe('one');

  expect(await reopened.deleteToken('codex')).toBe(true);
  expect(await reopened.deleteToken('codex')).toBe(false);
  expect((await openVault({ path, key })).tokens()).toEqual([]);
});

test('a Secret write keeps the Jetons, and a Jeton write keeps the Secrets', async () => {
  const vault = await openVault({ path, key });
  await vault.addToken('codex', 'abc123');
  await vault.set('a', 'one');
  await vault.delete('a');
  await vault.set('b', 'two');
  const reopened = await openVault({ path, key });
  expect(reopened.tokens()).toHaveLength(1);
  expect(reopened.get('b')).toBe('two');
});
