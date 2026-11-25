import { afterEach, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  createBunPlatform,
  createFakePlatform,
  type FakeProgram,
} from '@umcp/platform';
import { PlatformStdioTransport } from '../../src/servers/stdio-transport.ts';

const idle: FakeProgram = () => {};
const env = { PATH: process.env.PATH ?? '' };

async function started(program: FakeProgram) {
  const platform = createFakePlatform({ srv: program });
  const transport = new PlatformStdioTransport(platform, {
    command: 'srv',
    args: [],
    env,
    group: { name: 'srv' },
  });
  await transport.start();
  return { platform, transport };
}

/** Lets the sequence take the steps that need no time to pass. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

test('a server that hears its stdin close needs nothing more', async () => {
  const { platform, transport } = await started(idle);
  await transport.close();
  expect(platform.stops).toEqual([['stdin']]);
  expect(platform.pendingTimers).toBe(0);
});

test('a server deaf to stdin gets SIGTERM after 2 s', async () => {
  const { platform, transport } = await started((io) => io.ignoreStdinClose());
  const closing = transport.close();
  await settle();
  expect(platform.stops).toEqual([['stdin']]);
  await platform.advance(1999);
  expect(platform.stops).toEqual([['stdin']]);
  await platform.advance(1);
  await closing;
  expect(platform.stops).toEqual([['stdin', 'SIGTERM']]);
});

test('a server that shrugs SIGTERM off is killed 2 s later', async () => {
  const { platform, transport } = await started((io) => {
    io.ignoreStdinClose();
    io.ignoreSigterm();
  });
  const closing = transport.close();
  await settle();
  await platform.advance(2000);
  expect(platform.stops).toEqual([['stdin', 'SIGTERM']]);
  await platform.advance(2000);
  await closing;
  expect(platform.stops).toEqual([['stdin', 'SIGTERM', 'SIGKILL']]);
  expect(platform.running).toBe(0);
});

let dir: string | undefined;
afterEach(async () => {
  if (dir !== undefined) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

test('a server that dies on its own takes the rest of its group with it', async () => {
  dir = await mkdtemp(join(tmpdir(), 'umcp-orphan-'));
  const pidFile = join(dir, 'pid');
  const transport = new PlatformStdioTransport(createBunPlatform(), {
    command: 'sh',
    args: ['-c', `sleep 30 & echo $! > ${pidFile}; exit 1`],
    env,
    group: { name: 'orphan' },
  });
  const closed = new Promise<void>((resolve) => {
    transport.onclose = resolve;
  });
  await transport.start();
  await closed;
  const orphan = Number((await readFile(pidFile, 'utf8')).trim());
  for (let i = 0; i < 100; i++) {
    try {
      process.kill(orphan, 0);
    } catch {
      return;
    }
    await sleep(20);
  }
  throw new Error(`pid ${orphan} outlived its server`);
});
