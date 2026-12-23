import { describe, expect, test } from 'bun:test';
import { PassThrough } from 'node:stream';
import {
  StdioServerTransport,
  serveStdio,
} from '@modelcontextprotocol/server/stdio';
import { createFakePlatform, type FakeProgram } from '@umcp/platform';
import type { ServerSpec } from '../../src/config/parse.ts';
import { createLogger } from '../../src/log/logger.ts';
import { createMasker } from '../../src/log/masker.ts';
import {
  backoffMs,
  createAggregatedServer,
  MAX_CONSECUTIVE_CRASHES,
  STABLE_RUN_MS,
} from '../../src/servers/aggregated-server.ts';
import type { SnapshotStore } from '../../src/servers/snapshot-store.ts';
import { createEchoServer } from '../fixtures/echo-server.ts';
import { echoProgram, startHarness } from './helpers.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

const spec = (overrides: Partial<ServerSpec> = {}): ServerSpec => ({
  name: 'echo',
  command: 'echo-server',
  args: [],
  env: {},
  startupTimeoutMs: MINUTE,
  callTimeoutMs: 5 * MINUTE,
  idleTimeoutMs: 'never',
  ...overrides,
});

const emptyStore: SnapshotStore = {
  read: () => Promise.resolve(undefined),
  write: () => Promise.resolve(),
  remove: () => Promise.resolve(),
};

async function setup(
  programs: Record<string, FakeProgram> = { 'echo-server': echoProgram },
  overrides: Partial<ServerSpec> = {},
) {
  const platform = createFakePlatform(programs);
  const lines: string[] = [];
  const log = createLogger({ write: (l) => lines.push(l), level: 'debug' });
  const server = await createAggregatedServer({
    spec: spec(overrides),
    platform,
    log,
    masker: createMasker(),
    env: {},
    store: emptyStore,
    onChange: () => {},
  });
  const logged = () =>
    lines.map((line) => JSON.parse(line.slice(3)) as Record<string, unknown>);
  return { server, platform, logged };
}

/** The error a call ends with, or undefined when it succeeds. */
const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error as Error & { errorCode?: string },
  );

/** Calls the tool that makes the fake server exit, and waits for the crash. */
async function crashOnce(t: Awaited<ReturnType<typeof setup>>) {
  const call = failureOf(t.server.call('crash', {}));
  // The handshake goes through before the clock jumps over the probe deadline.
  await t.platform.advance(0);
  // Long enough for any backoff, short of the 5 minutes of a stable run.
  await t.platform.advance(30 * SECOND);
  return call;
}

/** An echo server that exits with `code` when told to crash. */
const exitingWith =
  (code: number, stderrLines: string[] = []): FakeProgram =>
  ({ stdin, stdout, stderr, exit }) => {
    for (const line of stderrLines) stderr.write(`${line}\n`);
    return createEchoServer(() => exit(code)).connect(
      new StdioServerTransport(stdin, stdout),
    );
  };

describe('backoff', () => {
  test('none after the first crash, then 1 s, 2, 4, 8, capped at 30 s', () => {
    expect([1, 2, 3, 4, 5, 6, 7].map(backoffMs)).toEqual([
      0, 1000, 2000, 4000, 8000, 16_000, 30_000,
    ]);
    expect(backoffMs(40)).toBe(30_000);
  });
});

describe('crash', () => {
  test('a call in flight fails with an error that names the server, and is not replayed', async () => {
    const t = await setup();
    const error = await failureOf(t.server.call('crash', {}));
    expect(error?.errorCode).toBe('crashed');
    expect(error?.message).toContain('echo');
    // One launch, one call: nothing was sent again.
    expect(t.platform.spawned).toHaveLength(1);
    expect(t.server.state).toBe('crashed');
    expect(t.server.crashes).toBe(1);
    expect(t.platform.running).toBe(0);
  });

  test('an exit with code 0 is a crash too, with its code kept', async () => {
    const t = await setup({ 'echo-server': exitingWith(0) });
    await failureOf(t.server.call('crash', {}));
    expect(t.server.state).toBe('crashed');
    expect(t.server.lastCrash).toMatchObject({
      cause: 'exit',
      code: 0,
      signal: null,
    });
  });

  test('the next call relaunches at once after the first crash', async () => {
    const t = await setup();
    await failureOf(t.server.call('crash', {}));
    const result = await t.server.call('echo', { text: 'back' });
    expect(result.content).toEqual([{ type: 'text', text: 'back' }]);
    expect(t.platform.spawned).toHaveLength(2);
    expect(t.server.state).toBe('running');
    await t.server.stop();
  });

  test('a call during the delay waits for its end, then relaunches', async () => {
    const t = await setup();
    await crashOnce(t);
    const second = failureOf(t.server.call('crash', {}));
    await t.platform.advance(0);
    await second;
    // The second crash: the delay is 1 s.
    expect(t.server.crashes).toBe(2);
    let done = false;
    const waiting = t.server
      .call('echo', { text: 'late' })
      .finally(() => (done = true));
    await t.platform.advance(999);
    expect(done).toBe(false);
    expect(t.platform.spawned).toHaveLength(2);
    await t.platform.advance(1);
    expect((await waiting).content).toEqual([{ type: 'text', text: 'late' }]);
    expect(t.platform.spawned).toHaveLength(3);
    await t.server.stop();
  });

  test('a call that is cancelled while it waits for the delay ends at once', async () => {
    const t = await setup();
    await crashOnce(t);
    await failureOf(t.server.call('crash', {}));
    const controller = new AbortController();
    const waiting = failureOf(
      t.server.call('echo', { text: 'x' }, { signal: controller.signal }),
    );
    controller.abort();
    expect((await waiting)?.message).toContain('cancelled');
    expect(t.platform.spawned).toHaveLength(2);
  });
});

describe('failure', () => {
  async function failed(program: FakeProgram = echoProgram) {
    const t = await setup({ 'echo-server': program });
    for (let crash = 1; crash <= MAX_CONSECUTIVE_CRASHES; crash++) {
      await crashOnce(t);
    }
    return t;
  }

  test('the fifth crash in a row puts the server in failure', async () => {
    const t = await setup();
    for (let crash = 1; crash < MAX_CONSECUTIVE_CRASHES; crash++) {
      await crashOnce(t);
      expect(t.server.state).toBe('crashed');
      expect(t.server.crashes).toBe(crash);
    }
    await crashOnce(t);
    expect(t.server.state).toBe('failed');
    expect(t.server.crashes).toBe(MAX_CONSECUTIVE_CRASHES);
  });

  test('only the passage to failure is an error line, with the code and the stderr tail', async () => {
    const t = await failed(exitingWith(0, ['boom']));
    const errors = t.logged().filter((line) => line.level === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({
      event: 'server.failed',
      server: 'echo',
      crashes: 5,
      cause: 'exit',
      code: 0,
      stderrTail: ['boom'],
    });
  });

  test('calls fail at once with the cause, and nothing is launched', async () => {
    const t = await failed();
    const spawned = t.platform.spawned.length;
    const error = await failureOf(t.server.call('echo', { text: 'x' }));
    expect(error?.errorCode).toBe('server_failed');
    expect(error?.message).toContain('echo');
    expect(error?.message).toContain('5 crashes in a row');
    expect(error?.message).toContain('exited with code 3');
    expect(error?.message).toContain('UI');
    await t.server.discover();
    await t.platform.advance(60 * MINUTE);
    expect(t.platform.spawned).toHaveLength(spawned);
    expect(t.server.state).toBe('failed');
  });

  test('only a restart leaves it', async () => {
    const t = await failed();
    await t.server.restart();
    expect(t.server.state).toBe('sleeping');
    expect(t.server.crashes).toBe(0);
    const result = await t.server.call('echo', { text: 'again' });
    expect(result.content).toEqual([{ type: 'text', text: 'again' }]);
    await t.server.stop();
  });

  test('starts that fail count as crashes', async () => {
    const t = await setup({ 'echo-server': ({ exit }) => exit(1) });
    for (let attempt = 1; attempt <= MAX_CONSECUTIVE_CRASHES; attempt++) {
      const call = failureOf(t.server.call('echo', { text: 'x' }));
      await t.platform.advance(30 * SECOND);
      expect((await call)?.errorCode).toBe('server_failed');
    }
    expect(t.server.state).toBe('failed');
    expect(t.server.lastCrash?.cause).toBe('start');
  });

  /** A call that has to wait out the backoff of the crashes so far. */
  async function echoAfterBackoff(t: Awaited<ReturnType<typeof setup>>) {
    const call = t.server.call('echo', { text: 'x' });
    await t.platform.advance(30 * SECOND);
    return call;
  }

  test('the count starts again after 5 minutes of life', async () => {
    const t = await setup();
    await crashOnce(t);
    await crashOnce(t);
    expect(t.server.crashes).toBe(2);
    await echoAfterBackoff(t);
    await t.platform.advance(STABLE_RUN_MS);
    expect(t.server.crashes).toBe(0);
    // The next crash is a first one again: no delay.
    await failureOf(t.server.call('crash', {}));
    expect(t.server.crashes).toBe(1);
    const result = await t.server.call('echo', { text: 'ok' });
    expect(result.content).toEqual([{ type: 'text', text: 'ok' }]);
    await t.server.stop();
  });

  test('the count starts again after a normal stop', async () => {
    const t = await setup(
      { 'echo-server': echoProgram },
      { idleTimeoutMs: 10 * MINUTE },
    );
    await crashOnce(t);
    await crashOnce(t);
    expect(t.server.crashes).toBe(2);
    await echoAfterBackoff(t);
    await t.platform.advance(10 * MINUTE);
    expect(t.server.state).toBe('sleeping');
    expect(t.server.crashes).toBe(0);
  });
});

describe('stderr tail', () => {
  test('keeps 50 lines at most, masked, after a crash', async () => {
    const lines = Array.from({ length: 60 }, (_, i) => `line ${i}`);
    lines.push('token is hunter2-value');
    const t = await setup(
      { 'echo-server': exitingWith(1, lines) },
      { env: { API_KEY: 'hunter2-value' } },
    );
    await failureOf(t.server.call('crash', {}));
    const tail = t.server.lastCrash?.stderrTail ?? [];
    expect(tail).toHaveLength(50);
    expect(tail.at(-1)).toBe('token is «secret:echo/API_KEY»');
    expect(tail[0]).toBe('line 11');
    expect(tail.join('\n')).not.toContain('hunter2-value');
  });

  test('is freed by the next successful start, and the crash stays', async () => {
    const t = await setup({ 'echo-server': exitingWith(1, ['boom']) });
    await failureOf(t.server.call('crash', {}));
    expect(t.server.lastCrash?.stderrTail).toEqual(['boom']);
    await t.server.call('echo', { text: 'x' });
    expect(t.server.lastCrash).toMatchObject({ code: 1, stderrTail: [] });
    await t.server.stop();
  });

  test('is not kept after a normal stop', async () => {
    const t = await setup({ 'echo-server': exitingWith(1, ['noise']) });
    await t.server.call('echo', { text: 'x' });
    await t.server.stop();
    expect(t.server.lastCrash).toBeUndefined();
  });
});

describe('startup timeout and ping', () => {
  test('a server that never answers is stopped at startupTimeout and counted', async () => {
    const t = await setup(
      { 'echo-server': () => {} },
      { startupTimeoutMs: 5 * SECOND },
    );
    const call = failureOf(t.server.call('echo', { text: 'x' }));
    await t.platform.advance(5 * SECOND - 1);
    expect(t.server.state).toBe('starting');
    await t.platform.advance(1);
    const error = await call;
    expect(error?.message).toContain('did not answer within 5000 ms');
    expect(t.platform.running).toBe(0);
    expect(t.server.crashes).toBe(1);
    expect(t.server.lastCrash?.cause).toBe('start');
  });

  /**
   * A server that answers until `muted`, then goes silent without exiting.
   * `modern` answers `server/discover` and serves `2026-07-28`, which has no
   * `ping`.
   */
  function stuckServer(era: 'legacy' | 'modern' = 'legacy') {
    const control = { muted: false };
    const program: FakeProgram = ({ stdin, stdout, exit }) => {
      const proxy = new PassThrough();
      proxy.on('data', (chunk: Buffer) => {
        if (!control.muted) stdout.write(chunk);
      });
      const transport = new StdioServerTransport(stdin, proxy);
      if (era === 'modern') {
        serveStdio(() => createEchoServer(() => exit(3)), { transport });
        return;
      }
      return createEchoServer(() => exit(3)).connect(transport);
    };
    return { control, program };
  }

  const protocolOf = (t: Awaited<ReturnType<typeof setup>>) =>
    t.logged().find((line) => line.event === 'server.started')?.protocol;

  test('a 2026-07-28 server that answers server/discover is never stuck', async () => {
    const t = await setup({ 'echo-server': stuckServer('modern').program });
    await t.server.call('echo', { text: 'x' });
    expect(protocolOf(t)).toBe('2026-07-28');
    await t.platform.advance(5 * MINUTE);
    expect(t.server.state).toBe('running');
    expect(t.server.crashes).toBe(0);
    await t.server.stop();
  });

  test('a 2026-07-28 server: two probes in a row without an answer, stuck', async () => {
    const stuck = stuckServer('modern');
    const t = await setup({ 'echo-server': stuck.program });
    await t.server.call('echo', { text: 'x' });
    expect(protocolOf(t)).toBe('2026-07-28');
    stuck.control.muted = true;
    await t.platform.advance(30 * SECOND + 10 * SECOND);
    expect(t.server.state).toBe('running');
    await t.platform.advance(30 * SECOND + 10 * SECOND - 1);
    expect(t.server.state).toBe('running');
    await t.platform.advance(1);
    expect(t.server.state).toBe('crashed');
    expect(t.server.lastCrash?.cause).toBe('hang');
    expect(t.platform.running).toBe(0);
  });

  test('two pings in a row without an answer: stuck, stopped, counted as a crash', async () => {
    const stuck = stuckServer();
    const t = await setup({ 'echo-server': stuck.program });
    await t.server.call('echo', { text: 'x' });
    stuck.control.muted = true;
    // Pings at 30 s and 60 s, each given 10 s.
    await t.platform.advance(30 * SECOND + 10 * SECOND);
    expect(t.server.state).toBe('running');
    await t.platform.advance(30 * SECOND + 10 * SECOND - 1);
    expect(t.server.state).toBe('running');
    await t.platform.advance(1);
    expect(t.server.state).toBe('crashed');
    expect(t.server.crashes).toBe(1);
    expect(t.server.lastCrash?.cause).toBe('hang');
    expect(t.platform.running).toBe(0);
  });

  test('a ping that is answered again clears the miss', async () => {
    const stuck = stuckServer();
    const t = await setup({ 'echo-server': stuck.program });
    await t.server.call('echo', { text: 'x' });
    stuck.control.muted = true;
    await t.platform.advance(40 * SECOND);
    stuck.control.muted = false;
    await t.platform.advance(60 * SECOND);
    stuck.control.muted = true;
    await t.platform.advance(40 * SECOND);
    expect(t.server.state).toBe('running');
    await t.server.stop();
  });

  test('a call in flight on a stuck server fails, naming it', async () => {
    const stuck = stuckServer();
    const t = await setup({ 'echo-server': stuck.program });
    await t.server.call('echo', { text: 'x' });
    stuck.control.muted = true;
    const call = failureOf(t.server.call('hang', {}));
    await t.platform.advance(80 * SECOND);
    const error = await call;
    expect(error?.errorCode).toBe('crashed');
    expect(error?.message).toContain('echo');
  });
});

describe('states', () => {
  test('sleeping, starting, running, then sleeping again', async () => {
    const t = await setup(
      { 'echo-server': echoProgram },
      { idleTimeoutMs: MINUTE },
    );
    expect(t.server.state).toBe('sleeping');
    const call = t.server.call('echo', { text: 'x' });
    expect(t.server.state).toBe('starting');
    await call;
    expect(t.server.state).toBe('running');
    expect(t.server.pid).toBeGreaterThan(0);
    await t.platform.advance(MINUTE);
    expect(t.server.state).toBe('sleeping');
    expect(t.server.pid).toBeUndefined();
  });
});

describe('restart and drain', () => {
  test('the old instance is stopping while it ends its call, and new calls go to a new one', async () => {
    const t = await setup();
    const controller = new AbortController();
    const slow = failureOf(
      t.server.call('hang', {}, { signal: controller.signal }),
    );
    await t.platform.advance(1);
    expect(t.server.state).toBe('running');

    let restarted = false;
    const restart = t.server.restart().then(() => (restarted = true));
    expect(t.server.state).toBe('stopping');
    expect(t.server.running).toBe(false);

    const result = await t.server.call('echo', { text: 'new' });
    expect(result.content).toEqual([{ type: 'text', text: 'new' }]);
    expect(t.platform.spawned).toHaveLength(2);
    expect(t.server.state).toBe('running');
    // The old one has not been cut: its call still holds it.
    expect(t.platform.running).toBe(2);
    expect(restarted).toBe(false);

    controller.abort();
    await slow;
    await restart;
    expect(t.platform.running).toBe(1);
    await t.server.stop();
  });

  test('the calls of the old instance stay bounded by their call timeout', async () => {
    const t = await setup(
      { 'echo-server': echoProgram },
      { callTimeoutMs: 2 * MINUTE },
    );
    const slow = failureOf(t.server.call('hang', {}));
    await t.platform.advance(1);
    const restart = t.server.restart();
    await t.platform.advance(2 * MINUTE);
    expect((await slow)?.errorCode).toBe('timeout');
    await restart;
    expect(t.platform.running).toBe(0);
  });

  test('a restart with no call going on stops the instance at once', async () => {
    const t = await setup();
    await t.server.call('echo', { text: 'x' });
    await t.server.restart();
    expect(t.platform.running).toBe(0);
    expect(t.server.state).toBe('sleeping');
  });

  test('stop() gives the calls in flight their delay, no more', async () => {
    const t = await setup();
    const slow = failureOf(t.server.call('hang', {}));
    await t.platform.advance(1);
    let stopped = false;
    const stopping = t.server.stop(10 * SECOND).then(() => (stopped = true));
    const refused = await failureOf(t.server.call('echo', { text: 'x' }));
    expect(refused?.errorCode).toBe('server_failed');
    await t.platform.advance(10 * SECOND - 1);
    expect(stopped).toBe(false);
    await t.platform.advance(1);
    await stopping;
    expect((await slow)?.errorCode).toBe('crashed');
    expect(t.platform.running).toBe(0);
  });

  test('stop() does not wait when the calls end by themselves', async () => {
    const t = await setup();
    await t.server.call('echo', { text: 'warm' });
    const call = t.server.call('echo', { text: 'x' });
    const stopping = t.server.stop(10 * SECOND);
    await call;
    await stopping;
    expect(t.platform.running).toBe(0);
  });
});

describe('Gateway', () => {
  const noisy = exitingWith(0, ['boom with s3cret']);

  test('/health tells a sleeping server from a crashed one, and degrades on a failed one', async () => {
    const h = await startHarness(
      {
        echo: { command: 'echo-server', env: { TOKEN: 's3cret' } },
        idle: { command: 'echo-server' },
      },
      { 'echo-server': noisy },
    );
    const health = () =>
      h.gateway.fetch(
        new Request('http://127.0.0.1:7337/health', {
          headers: { authorization: 'Bearer test-token' },
        }),
      );
    const body = async () =>
      (await (await health()).json()) as {
        status: string;
        servers: Record<
          string,
          {
            state: string;
            crashes?: number;
            last_crash?: { code: number; stderr_tail: string[] };
            reason?: string;
          }
        >;
      };
    expect((await body()).servers.echo?.state).toBe('sleeping');

    const session = await h.connect();
    const crashCall = async () => {
      const call = session.callTool({ name: 'echo_crash', arguments: {} }).then(
        () => undefined,
        (error: unknown) => error,
      );
      await h.platform.advance(30 * SECOND);
      return call;
    };
    await crashCall();
    let state = await body();
    expect(state.status).toBe('ok');
    expect(state.servers.echo?.state).toBe('crashed');
    expect(state.servers.echo?.crashes).toBe(1);
    expect(state.servers.idle?.state).toBe('sleeping');
    for (let i = 1; i < MAX_CONSECUTIVE_CRASHES; i++) await crashCall();

    state = await body();
    expect(state.status).toBe('degraded');
    expect(state.servers.echo?.state).toBe('failed');
    expect(state.servers.echo?.crashes).toBe(5);
    expect(state.servers.echo?.last_crash).toMatchObject({
      code: 0,
      stderr_tail: ['boom with «secret:echo/TOKEN»'],
    });
    expect(state.servers.echo?.reason).toContain('5 crashes in a row');
    expect(JSON.stringify(state)).not.toContain('s3cret');
    expect(h.gateway.problems().map((p) => p.code)).toContain('entry_failed');

    const refused = await session
      .callTool({ name: 'echo_echo', arguments: { text: 'x' } })
      .then(
        () => undefined,
        (error: unknown) => error as Error,
      );
    expect(refused?.message).toContain('in failure');
    await h.close();
  });

  test('stopping cuts the listen streams at once and gives the calls 10 s', async () => {
    const h = await startHarness({ echo: { command: 'echo-server' } });
    const session = await h.connect();
    const subscription = await session.listen({ toolsListChanged: true });
    const call = session.callTool({ name: 'echo_hang', arguments: {} }).then(
      () => 'ended',
      () => 'failed',
    );
    await h.platform.advance(1);

    let stopped = false;
    const stopping = h.gateway.stop().then(() => (stopped = true));
    // No clock moved: the stream is already cut, the call is still held.
    expect(await subscription.closed).not.toBe('local');
    expect(stopped).toBe(false);
    expect(h.platform.running).toBe(1);

    await h.platform.advance(10 * SECOND);
    await stopping;
    expect(h.platform.running).toBe(0);
    expect(await call).toBe('failed');
    await h.close();
  });
});
