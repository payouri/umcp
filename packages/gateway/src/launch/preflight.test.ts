import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dockerSocketPreflight, UnlaunchableError } from './preflight.ts';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'umcp-preflight-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

test('refuses docker, as unlaunchable, when the socket is absent', async () => {
  const socket = join(dir, 'docker.sock');
  const error = await dockerSocketPreflight(socket)({
    command: '/usr/bin/docker',
    args: ['run'],
  })?.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(UnlaunchableError);
  expect(error).toHaveProperty(
    'message',
    expect.stringContaining(
      `mount /var/run/docker.sock of the host at ${socket}`,
    ),
  );
});

test('lets docker through when the socket is there', async () => {
  const socket = join(dir, 'docker.sock');
  await writeFile(socket, '');
  const check = dockerSocketPreflight(socket)({ command: 'docker', args: [] });
  expect(check).toBeDefined();
  expect(await check).toBeUndefined();
});

test('has nothing to check for a command that is not docker', () => {
  expect(
    dockerSocketPreflight(join(dir, 'docker.sock'))({
      command: 'npx',
      args: [],
    }),
  ).toBeUndefined();
});
