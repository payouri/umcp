import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureConfigFile, ensureToken } from './provision.ts';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'umcp-provision-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

test('ensureConfigFile never overwrites a Config', async () => {
  const path = join(dir, 'sub', 'config.jsonc');
  await ensureConfigFile(path);
  const empty = await readFile(path, 'utf8');
  await writeFile(path, '{ "mine": true }');
  await ensureConfigFile(path);
  expect(await readFile(path, 'utf8')).toBe('{ "mine": true }');
  expect(empty).not.toBe('');
});

test('ensureToken makes a Jeton once, and then reports there is nothing to show', async () => {
  const options = {
    vaultPath: join(dir, 'secrets.json'),
    key: new Uint8Array(32).fill(1),
    name: 'claude-code',
  };
  const first = await ensureToken(options);
  expect(first?.value).toStartWith('umcp_');
  expect(await ensureToken(options)).toBeUndefined();
});
