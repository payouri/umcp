import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakePlatform } from '@umcp/platform';
import type { ServerSpec } from '../../src/config/parse.ts';
import { dockerSocketPreflight } from '../../src/launch/preflight.ts';
import { createLogger } from '../../src/log/logger.ts';
import { createMasker } from '../../src/log/masker.ts';
import { createAggregatedServer } from '../../src/servers/aggregated-server.ts';
import { echoProgram } from './helpers.ts';

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'umcp-docker-socket-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const spec = (command: string): ServerSpec => ({
  name: 'box',
  command,
  args: ['run', '-i', 'some/image'],
  env: {},
  startupTimeoutMs: 5000,
  callTimeoutMs: 60_000,
  idleTimeoutMs: 'never',
});

async function setup(command: string, dockerSocket: string | undefined) {
  const platform = createFakePlatform({
    docker: echoProgram,
    'echo-server': echoProgram,
  });
  const server = await createAggregatedServer({
    spec: spec(command),
    platform,
    log: createLogger({ write: () => {} }),
    masker: createMasker(),
    env: {},
    ...(dockerSocket === undefined
      ? {}
      : { preflight: dockerSocketPreflight(dockerSocket) }),
    store: {
      read: () => Promise.resolve(undefined),
      write: () => Promise.resolve(),
      remove: () => Promise.resolve(),
    },
    onChange: () => {},
  });
  return { server, platform };
}

test('a docker entry fails at once, and says what to mount, when the socket is absent', async () => {
  const socket = join(dir, 'docker.sock');
  const { server, platform } = await setup('docker', socket);
  const error = await server.discover().then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeUndefined();
  expect(server.state).toBe('failed');
  expect(server.failure).toContain(
    `mount /var/run/docker.sock of the host at ${socket}`,
  );
  expect(platform.spawned).toHaveLength(0);
});

test('a docker entry starts when the socket is there', async () => {
  const socket = join(dir, 'docker.sock');
  await writeFile(socket, '');
  const { server, platform } = await setup('docker', socket);
  await server.discover();
  expect(server.state).not.toBe('failed');
  expect(platform.spawned).toHaveLength(1);
});

test('a docker entry is left alone when no socket is required', async () => {
  const { server, platform } = await setup('docker', undefined);
  await server.discover();
  expect(server.state).not.toBe('failed');
  expect(platform.spawned).toHaveLength(1);
});

test('an entry that is not docker never needs the socket', async () => {
  const { server, platform } = await setup(
    'echo-server',
    join(dir, 'docker.sock'),
  );
  await server.discover();
  expect(server.state).not.toBe('failed');
  expect(platform.spawned).toHaveLength(1);
});
