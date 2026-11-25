import { afterEach, describe, expect, test } from 'bun:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { LOG_LEVEL_META_KEY } from '@modelcontextprotocol/client';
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

async function start(era: 'legacy' | 'modern') {
  spy = createRelaySpy();
  harness = await startHarness(
    { relay: { command: 'relay-server', args: [] } },
    { 'relay-server': relayProgram(() => spy, era) },
  );
  return harness;
}

const protocolOf = (h: Harness) =>
  h.logs.find((line) => line.event === 'server.started')?.protocol;

const serverMessages = (h: Harness) =>
  h.logs.filter((line) => line.event === 'server.message');

async function until(condition: () => boolean) {
  for (let tries = 0; tries < 200 && !condition(); tries++) await sleep(10);
  expect(condition()).toBe(true);
}

const MODERN = { versionNegotiation: { mode: 'auto' as const } };

describe('a 2025-11-25 server', () => {
  test('is initialized with no capability at all', async () => {
    const h = await start('legacy');
    expect(protocolOf(h)).toBe('2025-11-25');
    expect(spy.capabilities).toEqual([{}]);
  });

  test('a request of the server to its client gets a JSON-RPC error, relayed to nobody', async () => {
    const h = await start('legacy');
    let asked = 0;
    const session = await h.connect({ capabilities: { roots: {} } });
    session.setRequestHandler('roots/list', () => {
      asked += 1;
      return { roots: [] };
    });

    await session.callTool({ name: 'relay_ask_client', arguments: {} });
    expect(spy.clientAnswers).toHaveLength(1);
    expect(spy.clientAnswers[0]).not.toBe('answered');
    expect(asked).toBe(0);
  });

  test('its notifications/message go to the journal and never to a Session', async () => {
    const h = await start('legacy');
    const session = await h.connect();
    let heard = 0;
    session.setNotificationHandler('notifications/message', () => {
      heard += 1;
    });
    await session.callTool({ name: 'relay_speak', arguments: {} });
    await until(() => serverMessages(h).length === 1);
    expect(serverMessages(h)[0]).toMatchObject({
      // A Runtime Error: the service goes on, so the journal says `warn`.
      level: 'warn',
      serverLevel: 'error',
      server: 'relay',
      message: 'something went wrong inside',
    });
    expect(heard).toBe(0);
  });

  test('logging/setLevel of a Session is never forwarded', async () => {
    const h = await start('legacy');
    const session = await h.connect();
    await session.setLoggingLevel('debug').then(
      () => undefined,
      () => undefined,
    );
    await session.callTool({ name: 'relay_steps', arguments: {} });
    expect(spy.setLevels).toEqual([]);
  });

  test('is never sent a logLevel', async () => {
    const h = await start('legacy');
    const session = await h.connect(MODERN);
    await session.callTool({
      name: 'relay_steps',
      arguments: {},
      _meta: { [LOG_LEVEL_META_KEY]: 'debug' },
    });
    expect(spy.logLevels).toEqual([undefined]);
  });
});

describe('a 2026-07-28 server', () => {
  test('is probed with server/discover, and its revision is kept', async () => {
    const h = await start('modern');
    expect(protocolOf(h)).toBe('2026-07-28');
  });

  test('is told no client capability', async () => {
    const h = await start('modern');
    const session = await h.connect(MODERN);
    await session.callTool({ name: 'relay_steps', arguments: {} });
    expect(spy.capabilities).toEqual([{}]);
  });

  test('is asked for error logs when the Session says nothing', async () => {
    const h = await start('modern');
    const session = await h.connect(MODERN);
    await session.callTool({ name: 'relay_speak', arguments: {} });
    expect(spy.logLevels).toEqual(['error']);
    await until(() => serverMessages(h).length === 1);
  });

  test('gets the logLevel of the Session, in _meta', async () => {
    const h = await start('modern');
    const session = await h.connect(MODERN);
    await session.callTool({
      name: 'relay_speak',
      arguments: {},
      _meta: { [LOG_LEVEL_META_KEY]: 'critical' },
    });
    expect(spy.logLevels).toEqual(['critical']);
    // `error` is below `critical`: the server stays quiet.
    await sleep(50);
    expect(serverMessages(h)).toEqual([]);
  });

  test('a 2025-11-25 Session reaches it too', async () => {
    const h = await start('modern');
    const session = await h.connect();
    expect(session.getNegotiatedProtocolVersion()).toBe('2025-11-25');
    const result = await session.callTool({
      name: 'relay_steps',
      arguments: {},
    });
    expect(result.content).toEqual([{ type: 'text', text: 'done' }]);
    expect(spy.logLevels).toEqual(['error']);
  });

  test('its progress and the Session token stay apart', async () => {
    const h = await start('modern');
    const session = await h.connect(MODERN);
    const seen: number[] = [];
    await session.callTool(
      { name: 'relay_steps', arguments: {}, _meta: { progressToken: 'mine' } },
      { onprogress: (progress) => seen.push(progress.progress) },
    );
    expect(seen).toEqual([1, 2, 3]);
    expect(spy.tokens[0]).not.toBe('mine');
  });
});

describe.each([
  ['2025-11-25', undefined],
  ['2026-07-28', MODERN],
] as const)(
  'cancellation by the server, Session on %s',
  (_revision, options) => {
    test('a cancel naming a request of the Gateway reaches that Session, under its own id', async () => {
      const h = await start('legacy');
      const session = await h.connect(options);
      const cancelled: Array<{ requestId?: unknown; reason?: unknown }> = [];
      session.setNotificationHandler(
        'notifications/cancelled',
        (notification) => {
          cancelled.push(notification.params);
        },
      );
      const error = await session
        .callTool({ name: 'relay_cancel_self', arguments: {} })
        .then(
          () => undefined,
          (caught: unknown) => caught as Error,
        );
      expect(error?.message).toMatch(/cancelled the call: the server gave up/);
      await until(() => cancelled.length === 1);
      expect(cancelled[0]?.reason).toBe('the server gave up');
      expect(cancelled[0]?.requestId).toBeDefined();
      expect(
        h.logs.some(
          (line) => line.event === 'tool.call' && line.outcome === 'cancelled',
        ),
      ).toBe(true);
    });

    test('a cancel naming a request nobody sent is ignored', async () => {
      const h = await start('legacy');
      const session = await h.connect(options);
      let heard = 0;
      session.setNotificationHandler('notifications/cancelled', () => {
        heard += 1;
      });
      const result = await session.callTool({
        name: 'relay_cancel_stranger',
        arguments: {},
      });
      expect(result.content).toEqual([{ type: 'text', text: 'still here' }]);
      expect(heard).toBe(0);
    });
  },
);
