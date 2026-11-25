import { afterEach, describe, expect, test } from 'bun:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { FakeProgram } from '@umcp/platform';
import {
  createRelaySpy,
  type RelayServerSpy,
  relayProgram,
} from '../fixtures/relay-server.ts';
import { type Harness, startHarness } from './helpers.ts';

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

let spy: RelayServerSpy = createRelaySpy();
const program = relayProgram(() => spy, 'legacy');

const MODERN = { versionNegotiation: { mode: 'auto' as const } };
const REVISIONS = [
  ['2025-11-25', undefined],
  ['2026-07-28', MODERN],
] as const;

async function start(
  entry: Record<string, unknown> = {},
  relay: FakeProgram = program,
) {
  spy = createRelaySpy();
  harness = await startHarness(
    { relay: { command: 'relay-server', args: [], ...entry } },
    { 'relay-server': relay },
  );
  return harness;
}

const connectTo =
  (h: Harness) => (options?: Parameters<Harness['connect']>[0]) =>
    h.connect(options);

/** Lets the pipes of the fake process and the SDK settle. */
const settle = () => sleep(25);

async function until(condition: () => boolean) {
  for (let tries = 0; tries < 200 && !condition(); tries++) await sleep(10);
  expect(condition()).toBe(true);
}

describe.each(REVISIONS)('progress relay, %s', (revision, options) => {
  test('each progress comes back to its Session with the Session token', async () => {
    const connect = connectTo(await start());
    const session = await connect(options);
    expect(session.getNegotiatedProtocolVersion()).toBe(revision);

    const seen: Array<Record<string, unknown>> = [];
    const result = await session.callTool(
      { name: 'relay_steps', arguments: {} },
      { onprogress: (progress) => seen.push({ ...progress }) },
    );
    expect(result.content).toEqual([{ type: 'text', text: 'done' }]);
    expect(seen).toEqual([
      { progress: 1, total: 3, message: 'step 1' },
      { progress: 2, total: 3, message: 'step 2' },
      { progress: 3, total: 3, message: 'step 3' },
    ]);
  });

  test('the Session token never reaches the server', async () => {
    const connect = connectTo(await start());
    const session = await connect(options);
    // The SDK uses the request id as the token: make the Session's one stand out.
    await session.callTool(
      {
        name: 'relay_steps',
        arguments: {},
        _meta: { progressToken: 'mine-42' },
      },
      { onprogress: () => {} },
    );
    expect(spy.tokens).toHaveLength(1);
    expect(spy.tokens[0]).not.toBe('mine-42');
    expect(spy.tokens[0]).toBeDefined();
    expect(spy.metaKeys.flat()).not.toContain('umcp/call');
  });

  test('two Sessions get only their own progress, under their own token', async () => {
    const connect = connectTo(await start());
    const first = await connect(options);
    const second = await connect(options);
    const firstSeen: number[] = [];
    const secondSeen: number[] = [];
    await Promise.all([
      first.callTool(
        { name: 'relay_steps', arguments: {} },
        { onprogress: (progress) => firstSeen.push(progress.progress) },
      ),
      second.callTool(
        { name: 'relay_steps', arguments: {} },
        { onprogress: (progress) => secondSeen.push(progress.progress) },
      ),
    ]);
    expect(firstSeen).toEqual([1, 2, 3]);
    expect(secondSeen).toEqual([1, 2, 3]);
  });

  test('a Session that sent no token gets no progress, and the call still works', async () => {
    const connect = connectTo(await start());
    const session = await connect(options);
    const result = await session.callTool({
      name: 'relay_steps',
      arguments: {},
    });
    expect(result.content).toEqual([{ type: 'text', text: 'done' }]);
  });

  test('calls of several Sessions run at once, with no lock and no queue', async () => {
    const h = await start();
    // The Discovery launched the server once and let it sleep.
    const launched = h.platform.spawned.length;
    const connect = connectTo(h);
    const sessions = await Promise.all([
      connect(options),
      connect(options),
      connect(options),
    ]);
    const calls = sessions.map((session) =>
      session.callTool({ name: 'relay_wait', arguments: {} }),
    );
    // All three are inside the server at the same time, before any answer.
    await until(() => spy.tokens.length === 3);
    spy.release();
    const results = await Promise.all(calls);
    expect(results.map((result) => result.content)).toEqual([
      [{ type: 'text', text: 'released' }],
      [{ type: 'text', text: 'released' }],
      [{ type: 'text', text: 'released' }],
    ]);
    expect(h.platform.spawned).toHaveLength(launched + 1);
  });
});

describe('call timeout', () => {
  test('the deadline cancels the call at the server and fails the Session, without a restart', async () => {
    const h = await start({ callTimeout: '10s' });
    const connect = connectTo(h);
    const { platform } = h;
    // The Discovery launched the server once and let it sleep.
    const launched = platform.spawned.length;
    const session = await connect();
    const call = session
      .callTool({ name: 'relay_wait_for_cancel', arguments: {} })
      .then(
        () => undefined,
        (caught: unknown) => caught as Error,
      );
    await until(() => spy.tokens.length === 1);

    await platform.advance(9_999);
    expect(spy.cancelled).toEqual([]);
    await platform.advance(1);

    const error = await call;
    expect(error?.message).toMatch(/did not answer within 10000 ms/);
    await until(() => spy.cancelled.length === 1);
    expect(platform.spawned).toHaveLength(launched + 1);
    expect(platform.running).toBe(1);
    const again = await session.callTool({
      name: 'relay_steps',
      arguments: {},
    });
    expect(again.content).toEqual([{ type: 'text', text: 'done' }]);
    expect(
      harness?.logs.some(
        (line) => line.event === 'tool.call' && line.errorCode === 'timeout',
      ),
    ).toBe(true);
  });

  test('each progress of the server starts the deadline over', async () => {
    const h = await start({ callTimeout: '10s' });
    const connect = connectTo(h);
    const { platform } = h;
    const session = await connect();
    const call = session
      .callTool(
        { name: 'relay_trickle', arguments: {} },
        { onprogress: () => {} },
      )
      .then(
        (result) => result,
        (caught: unknown) => caught as Error,
      );
    await until(() => spy.tokens.length === 1);
    for (const progress of [1, 2, 3]) {
      await platform.advance(9_000);
      await spy.emitProgress(progress);
      await settle();
    }
    // 27 s in: far past one deadline, and still alive.
    spy.release();
    expect(await call).toMatchObject({
      content: [{ type: 'text', text: 'released' }],
    });
  });

  test('the heartbeat does not start the deadline over', async () => {
    const h = await start({ callTimeout: '3m' });
    const connect = connectTo(h);
    const { platform } = h;
    const session = await connect();
    const seen: number[] = [];
    const call = session
      .callTool(
        { name: 'relay_wait', arguments: {} },
        { onprogress: (progress) => seen.push(progress.progress) },
      )
      .then(
        () => undefined,
        (caught: unknown) => caught as Error,
      );
    await until(() => spy.tokens.length === 1);
    await platform.advance(179_999);
    await settle();
    await platform.advance(1);
    expect((await call)?.message).toMatch(/did not answer within 180000 ms/);
    expect(seen.length).toBeGreaterThanOrEqual(2);
  });
});

describe('heartbeat', () => {
  test('a waiting call gets a progress every 60 s, without advancing', async () => {
    const h = await start();
    const connect = connectTo(h);
    const { platform } = h;
    const session = await connect();
    const seen: Array<Record<string, unknown>> = [];
    const call = session.callTool(
      { name: 'relay_trickle', arguments: {} },
      { onprogress: (progress) => seen.push({ ...progress }) },
    );
    await until(() => spy.tokens.length === 1);

    await platform.advance(59_999);
    await settle();
    expect(seen).toEqual([]);

    await platform.advance(1);
    await until(() => seen.length === 1);
    expect(seen[0]).toEqual({ progress: 0 });

    await spy.emitProgress(7);
    await until(() => seen.length === 2);
    await platform.advance(60_000);
    await until(() => seen.length === 3);
    // The real progress passes as it is; the beat repeats the last value.
    expect(seen.map((progress) => progress.progress)).toEqual([0, 7, 7]);

    spy.release();
    await call;
    const pending = platform.pendingTimers;
    await platform.advance(600_000);
    expect(seen).toHaveLength(3);
    expect(platform.pendingTimers).toBeLessThanOrEqual(pending);
  });

  test('a 2026-07-28 server, which has no ping, gets its beat while it answers server/discover', async () => {
    const h = await start(
      {},
      relayProgram(() => spy, 'modern'),
    );
    const { platform } = h;
    const session = await connectTo(h)();
    const seen: number[] = [];
    const call = session.callTool(
      { name: 'relay_wait', arguments: {} },
      { onprogress: (progress) => seen.push(progress.progress) },
    );
    await until(() => spy.tokens.length === 1);

    await platform.advance(60_000);
    await until(() => seen.length === 1);

    spy.release();
    await call;
  });

  test('no beat for a Session that sent no token', async () => {
    const h = await start();
    const connect = connectTo(h);
    const { platform } = h;
    const session = await connect();
    const call = session.callTool({ name: 'relay_wait', arguments: {} });
    await until(() => spy.tokens.length === 1);
    await platform.advance(60_000);
    await settle();
    spy.release();
    expect((await call).content).toEqual([{ type: 'text', text: 'released' }]);
  });

  test('a server that does not answer the ping gets no beat, until it does', async () => {
    const h = await start();
    const connect = connectTo(h);
    const { platform } = h;
    const session = await connect();
    const seen: number[] = [];
    const call = session.callTool(
      { name: 'relay_wait', arguments: {} },
      { onprogress: (progress) => seen.push(progress.progress) },
    );
    await until(() => spy.tokens.length === 1);

    // The supervisor's own ping, at 30 s, is answered.
    await platform.advance(30_000);
    spy.mutePing = true;
    await platform.advance(30_000);
    // The ping has 10 s, then the beat is given up. One ping missed is not
    // yet a stuck server.
    await platform.advance(10_000);
    await settle();
    expect(seen).toEqual([]);

    spy.mutePing = false;
    await platform.advance(50_000);
    await until(() => seen.length === 1);

    spy.release();
    await call;
  });
});

describe('Session cancellation', () => {
  test('reaches the server through the abort signal', async () => {
    const connect = connectTo(await start());
    const session = await connect(MODERN);
    const controller = new AbortController();
    const call = session
      .callTool(
        { name: 'relay_wait_for_cancel', arguments: {} },
        { signal: controller.signal },
      )
      .then(
        () => undefined,
        (caught: unknown) => caught,
      );
    await until(() => spy.tokens.length === 1);
    controller.abort('pressed Esc');
    expect(await call).toBeDefined();
    await until(() => spy.cancelled.length === 1);
    expect(
      harness?.logs.some(
        (line) => line.event === 'tool.call' && line.outcome === 'cancelled',
      ),
    ).toBe(true);
  });
});
