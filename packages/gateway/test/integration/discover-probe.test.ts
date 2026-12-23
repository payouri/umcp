import { describe, expect, test } from 'bun:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Snapshot } from '@umcp/contracts';
import { createFakePlatform, type FakeProgram } from '@umcp/platform';
import type { ServerSpec } from '../../src/config/parse.ts';
import { createLogger } from '../../src/log/logger.ts';
import { createMasker } from '../../src/log/masker.ts';
import { createAggregatedServer } from '../../src/servers/aggregated-server.ts';
import type { SnapshotStore } from '../../src/servers/snapshot-store.ts';
import {
  type ProbeShyBehaviour,
  createRelaySpy,
  probeShyProgram,
  relayProgram,
} from '../fixtures/relay-server.ts';

const SECOND = 1000;

const spec = (overrides: Partial<ServerSpec> = {}): ServerSpec => ({
  name: 'shy',
  command: 'shy-server',
  args: [],
  env: {},
  startupTimeoutMs: 60 * SECOND,
  callTimeoutMs: 300 * SECOND,
  idleTimeoutMs: 'never',
  ...overrides,
});

function memoryStore(): SnapshotStore {
  let kept: Snapshot | undefined;
  return {
    read: () => Promise.resolve(kept),
    write: (_name, next) => {
      kept = next;
      return Promise.resolve();
    },
    remove: () => {
      kept = undefined;
      return Promise.resolve();
    },
  };
}

async function setup(
  behaviour?: (launch: number) => ProbeShyBehaviour,
  overrides: Partial<ServerSpec> = {},
  program?: FakeProgram,
) {
  const firstMethods: string[] = [];
  const command = overrides.command ?? 'shy-server';
  const platform = createFakePlatform({
    [command]: program ?? probeShyProgram(firstMethods, behaviour),
  });
  const lines: string[] = [];
  const server = await createAggregatedServer({
    spec: spec(overrides),
    platform,
    log: createLogger({ write: (l) => lines.push(l), level: 'debug' }),
    masker: createMasker(),
    env: {},
    store: memoryStore(),
    onChange: () => {},
  });
  const logged = (event: string) =>
    lines
      .map((line) => JSON.parse(line.slice(3)) as Record<string, unknown>)
      .filter((line) => line.event === event);
  return { server, platform, logged, firstMethods };
}

type Setup = Awaited<ReturnType<typeof setup>>;

async function until(condition: () => boolean) {
  for (let tries = 0; tries < 300 && !condition(); tries++) await sleep(10);
  expect(condition()).toBe(true);
}

/** Prewarms, and lets the probe deadline pass if the server stays silent. */
async function start(t: Setup, probeMs = 10 * SECOND) {
  const started = t.server.prewarm();
  await until(() => t.firstMethods.length > 0);
  await t.platform.advance(probeMs);
  await started;
}

/** Stops the instance, so that the next call is a new start. */
async function wake(t: Setup) {
  await t.server.stopAll();
  const before = t.firstMethods.length;
  const started = t.server.prewarm();
  await until(() => t.firstMethods.length > before);
  return { started, first: t.firstMethods[before] };
}

describe('a server that does not survive server/discover', () => {
  test('silent on the probe, it starts through initialize in a second process', async () => {
    const t = await setup();
    await start(t);

    expect(t.server.state).toBe('running');
    expect(t.server.tools.map((tool) => tool.name)).toEqual(['ping_me']);
    expect(t.firstMethods).toEqual(['server/discover', 'initialize']);
    expect(t.platform.spawned).toHaveLength(2);
    expect(t.platform.running).toBe(1);
    await t.server.stop();
  });

  test('a relaunch that succeeds writes one line and counts no crash', async () => {
    const t = await setup();
    await start(t);

    expect(t.logged('server.relaunched')).toHaveLength(1);
    expect(t.logged('server.relaunched')[0]).toMatchObject({
      server: 'shy',
      reason: 'silence',
    });
    expect(t.server.crashes).toBe(0);
    expect(t.server.lastCrash).toBeUndefined();
    expect(t.server.discoveryError).toBeUndefined();
    await t.server.stop();
  });

  test('a process that ends on the probe is replaced without waiting', async () => {
    const t = await setup((launch) =>
      launch === 0 ? { onProbe: 'exit' } : {},
    );
    // The clock never moves.
    await t.server.prewarm();

    expect(t.server.state).toBe('running');
    expect(t.platform.spawned).toHaveLength(2);
    expect(t.logged('server.relaunched')[0]).toMatchObject({ reason: 'exit' });
    await t.server.stop();
  });

  test('a server that answers the probe with an error gets one process', async () => {
    const answering: FakeProgram = ({ stdin, stdout }) => {
      stdin.on('data', (chunk: Buffer) => {
        for (const line of String(chunk).split('\n').filter(Boolean)) {
          const { id, method } = JSON.parse(line) as {
            id?: number;
            method: string;
          };
          if (id === undefined) continue;
          const reply =
            method === 'server/discover'
              ? { error: { code: -32601, message: 'Method not found' } }
              : {
                  result:
                    method === 'initialize'
                      ? {
                          protocolVersion: '2025-11-25',
                          capabilities: { tools: {} },
                          serverInfo: { name: 'a', version: '1' },
                        }
                      : { tools: [] },
                };
          stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id, ...reply })}\n`);
        }
      });
      stdin.on('end', () => stdout.end());
    };
    const t = await setup(undefined, {}, answering);
    await t.server.prewarm();

    expect(t.server.state).toBe('running');
    expect(t.platform.spawned).toHaveLength(1);
    await t.server.stopAll();
  });

  test('with a startupTimeout of 10 s, the probe lasts 5 s', async () => {
    const t = await setup(undefined, { startupTimeoutMs: 10 * SECOND });
    const started = t.server.prewarm();
    await until(() => t.firstMethods.length === 1);

    await t.platform.advance(5 * SECOND - 1);
    await sleep(20);
    expect(t.platform.spawned).toHaveLength(1);
    await t.platform.advance(1);
    await started;
    expect(t.platform.spawned).toHaveLength(2);
    expect(t.server.state).toBe('running');
    await t.server.stop();
  });

  test('two failed attempts count one crash, within startupTimeout', async () => {
    const t = await setup((launch) => ({
      onInitialize: 'silence',
      stderr: `process ${launch}`,
    }));
    const started = t.server.prewarm();
    await until(() => t.firstMethods.length === 1);
    await t.platform.advance(10 * SECOND);
    await until(() => t.firstMethods.length === 2);
    await t.platform.advance(50 * SECOND - 1);
    await sleep(20);
    expect(t.server.state).toBe('starting');
    await t.platform.advance(1);
    await started;

    expect(t.server.state).toBe('crashed');
    expect(t.server.crashes).toBe(1);
    expect(t.platform.spawned).toHaveLength(2);
    expect(t.platform.running).toBe(0);
    expect(t.server.lastCrash?.stderrTail).toEqual(['process 1']);
    expect(t.server.discoveryError).toStartWith(
      'did not answer server/discover, then failed on initialize: did not answer within 60000 ms',
    );
  });

  test('the crash keeps the exit code of the second process and what the probe met', async () => {
    const t = await setup(() => ({ onProbe: 'exit', onInitialize: 'exit' }));
    await t.server.prewarm();

    expect(t.server.lastCrash).toMatchObject({
      code: 2,
      afterProbe: { outcome: 'exit' },
    });
    expect(t.server.lastCrash?.afterProbe?.cause).toEndWith('(exit code 2)');
    expect(t.server.discoveryError).toStartWith(
      'exited on server/discover, then failed on initialize: ',
    );
  });

  test('after initialize is refused, the next start leaves the probe all of startupTimeout', async () => {
    const t = await setup(() => ({ onInitialize: 'refuse' }));
    await start(t);
    expect(t.server.state).toBe('crashed');

    const next = t.server.prewarm();
    await until(() => t.firstMethods.length === 3);
    await t.platform.advance(59 * SECOND);
    await sleep(20);
    expect(t.platform.spawned).toHaveLength(3);
    expect(t.server.state).toBe('starting');
    await t.platform.advance(SECOND);
    await next;
    expect(t.platform.spawned).toHaveLength(3);
  });
});

test('an error that names no request does not count as an answer to the probe', async () => {
  const firstMethods: string[] = [];
  const shy = probeShyProgram(firstMethods);
  const t = await setup(undefined, {}, (io) => {
    void shy(io);
    if (firstMethods.length > 0) return;
    const error = { code: -32600, message: 'Invalid Request' };
    io.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', error })}\n`);
  });
  await start({ ...t, firstMethods });

  expect(t.server.state).toBe('running');
  expect(t.logged('server.relaunched')[0]).toMatchObject({ reason: 'silence' });
  await t.server.stop();
});

test('a slow 2026-07-28 server starts once initialize was refused, and keeps starting', async () => {
  const firstMethods: string[] = [];
  const shy = probeShyProgram(firstMethods, () => ({ onInitialize: 'refuse' }));
  const modern = relayProgram(createRelaySpy, 'modern');
  let launches = 0;
  let wakeUp = () => {};
  const t = await setup(undefined, {}, (io) => {
    if (launches++ < 2) return shy(io);
    wakeUp = () => void modern(io);
  });
  await start({ ...t, firstMethods });
  expect(t.server.state).toBe('crashed');

  for (const launched of [3, 4]) {
    const started = t.server.prewarm();
    await until(() => launches === launched);
    await t.platform.advance(30 * SECOND);
    await sleep(20);
    wakeUp();
    await started;
    expect(t.server.state).toBe('running');
    expect(t.server.protocol).toBe('2026-07-28');
    expect(launches).toBe(launched);
    await t.server.stopAll();
  }
});

test('"Relancer" during the probe starts over instead of sending initialize', async () => {
  const t = await setup();
  const started = t.server.prewarm();
  await until(() => t.firstMethods.length === 1);
  await t.server.restart();
  await t.platform.advance(10 * SECOND);
  await until(() => t.firstMethods.length === 2);
  expect(t.firstMethods).toEqual(['server/discover', 'server/discover']);
  expect(t.logged('server.relaunched')).toHaveLength(0);

  await t.platform.advance(10 * SECOND);
  await started;
  expect(t.server.state).toBe('running');
  expect(t.server.crashes).toBe(0);
  await t.server.stop();
});

describe('the revision the Snapshot remembers', () => {
  test('a wake of a legacy server sends no server/discover', async () => {
    const t = await setup();
    await start(t);

    const { started, first } = await wake(t);
    await started;
    expect(first).toBe('initialize');
    expect(t.platform.spawned).toHaveLength(3);
    await t.server.stop();
  });

  /** Starts once, applies `change`, and says what the next start sends first. */
  async function firstAfter(change: (t: Setup) => unknown) {
    const t = await setup();
    await start(t);
    await change(t);
    const { started, first } = await wake(t);
    await t.platform.advance(10 * SECOND);
    await started;
    expect(t.server.state).toBe('running');
    await t.server.stop();
    return first;
  }

  test('changed options make the next start probe, and restart nothing', async () => {
    const first = await firstAfter((t) => {
      const spawned = t.platform.spawned.length;
      t.server.setOptions(spec({ startupTimeoutMs: 30 * SECOND }));
      expect(t.server.state).toBe('running');
      expect(t.platform.spawned).toHaveLength(spawned);
    });
    expect(first).toBe('server/discover');
  });

  test('a restart, for "Relancer" or a replaced Secret, makes the next start probe', async () => {
    expect(await firstAfter((t) => t.server.restart())).toBe('server/discover');
  });

  test('a probe asked for is done once', async () => {
    const t = await setup();
    await start(t);
    await t.server.restart();
    const probing = await wake(t);
    await t.platform.advance(10 * SECOND);
    await probing.started;

    const after = await wake(t);
    await after.started;
    expect(after.first).toBe('initialize');
    await t.server.stop();
  });

  test('a server that declares another version makes the next start probe', async () => {
    let version = '1.0.0';
    const t = await setup(() => ({ version }));
    await start(t);
    version = '2.0.0';

    const updated = await wake(t);
    await updated.started;
    expect(updated.first).toBe('initialize');
    const next = await wake(t);
    await t.platform.advance(10 * SECOND);
    await next.started;
    expect(next.first).toBe('server/discover');
    await t.server.stop();
  });
});

describe('a docker entry', () => {
  test('takes another container name for the second process, and leaves none', async () => {
    const t = await setup(undefined, {
      command: 'docker',
      args: ['run', '-i', '--rm', 'mcp/time'],
    });
    await start(t);

    const names = t.platform.spawned.map(
      (run) => run.args[run.args.indexOf('--name') + 1],
    );
    expect(names).toHaveLength(2);
    expect(new Set(names).size).toBe(2);
    await t.server.stopAll();
    const killed = t.platform.runs
      .filter((run) => run.args[0] === 'kill')
      .map((run) => run.args.at(-1));
    expect(killed).toEqual(names);
    expect(t.platform.running).toBe(0);
  });
});
