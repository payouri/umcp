import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KEY_BYTES, readMasterKey } from './master-key.ts';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'umcp-key-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

test('reads the systemd credential when the service has one', async () => {
  const key = Buffer.alloc(KEY_BYTES, 7);
  await writeFile(join(dir, 'universal-mcp-key'), key.toString('base64'));
  const read = await readMasterKey({ CREDENTIALS_DIRECTORY: dir }, dir);
  expect(Buffer.from(read).equals(key)).toBe(true);
});

test('a credential that is not a 32-byte key is refused', async () => {
  await writeFile(join(dir, 'universal-mcp-key'), 'c2hvcnQ=');
  const error = await readMasterKey({ CREDENTIALS_DIRECTORY: dir }, dir).catch(
    (e: unknown) => e,
  );
  expect(String(error)).toContain('must hold 32 bytes');
});

test('a service without the credential does not fall back to a dev key', async () => {
  const error = await readMasterKey({ CREDENTIALS_DIRECTORY: dir }, dir).catch(
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(Error);
});

test('dev creates a 0600 key file once, and reads the same key after', async () => {
  const env = { XDG_DATA_HOME: dir };
  const first = await readMasterKey(env, dir);
  expect(first.length).toBe(KEY_BYTES);
  const path = join(dir, 'universal-mcp', 'master.key');
  expect((await stat(path)).mode & 0o777).toBe(0o600);
  const second = await readMasterKey(env, dir);
  expect(Buffer.from(second).equals(Buffer.from(first))).toBe(true);
  expect((await readFile(path, 'utf8')).trim()).toBe(
    Buffer.from(first).toString('base64'),
  );
});
