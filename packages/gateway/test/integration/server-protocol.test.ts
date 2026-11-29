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

async function start(
  era: 'legacy' | 'modern',
  options?: Parameters<typeof startHarness>[2],
  entry: Record<string, unknown> = {},
) {
  spy = createRelaySpy();
  harness = await startHarness(
    { relay: { command: 'relay-server', args: [], ...entry } },
    { 'relay-server': relayProgram(() => spy, era) },
    options,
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

  test('is never sent a logLevel', async () => {
    const h = await start('legacy');
    const session = await h.connect();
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
    const session = await h.connect();
    await session.callTool({ name: 'relay_steps', arguments: {} });
    expect(spy.capabilities).toEqual([{}]);
  });

  test('is told the elicitation of a Session that declares it, and only that', async () => {
    const h = await start('modern');
    const session = await h.connect({ capabilities: { elicitation: {} } });
    await session.callTool({ name: 'relay_steps', arguments: {} });
    expect(spy.capabilities).toEqual([{ elicitation: {} }]);
  });

  test('is told no capability when the Session declares roots and sampling only', async () => {
    const h = await start('modern');
    const session = await h.connect({
      capabilities: { roots: {}, sampling: {} },
    });
    await session.callTool({ name: 'relay_steps', arguments: {} });
    expect(spy.capabilities).toEqual([{}]);
  });

  test('is asked for error logs when the Session says nothing', async () => {
    const h = await start('modern');
    const session = await h.connect();
    await session.callTool({ name: 'relay_speak', arguments: {} });
    expect(spy.logLevels).toEqual(['error']);
    await until(() => serverMessages(h).length === 1);
  });

  test('gets the logLevel of the Session, in _meta', async () => {
    const h = await start('modern');
    const session = await h.connect();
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

  test('its progress and the Session token stay apart', async () => {
    const h = await start('modern');
    const session = await h.connect();
    const seen: number[] = [];
    await session.callTool(
      { name: 'relay_steps', arguments: {}, _meta: { progressToken: 'mine' } },
      { onprogress: (progress) => seen.push(progress.progress) },
    );
    expect(seen).toEqual([1, 2, 3]);
    expect(spy.tokens[0]).not.toBe('mine');
  });
});

describe('cancellation by the server', () => {
  test('a cancel naming a request of the Gateway reaches that Session, under its own id', async () => {
    const h = await start('legacy');
    const session = await h.connect();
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
    const session = await h.connect();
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
});

describe('the elicitation relay to a 2026-07-28 server', () => {
  test('an inputRequired result logs its size and, with --log-payloads, its payload', async () => {
    const h = await start('modern', {
      logPayloads: true,
      settings: { logLevel: 'debug' },
    });
    const session = await h.connect({ capabilities: { elicitation: {} } });
    session.setRequestHandler('elicitation/create', () => ({
      action: 'accept',
      content: { confirm: true },
    }));
    await session.callTool({ name: 'relay_confirm', arguments: {} });

    const calls = h.logs.filter(
      (line) => line.event === 'tool.call' && line.tool === 'relay_confirm',
    );
    expect(calls.map((line) => line.outcome)).toEqual(['input_required', 'ok']);
    expect(calls[0]?.resultBytes).toBeGreaterThan(0);
    const results = h.logs.filter((line) => line.event === 'tool.call.result');
    expect(results).toHaveLength(2);
    expect(String(results[0]?.result)).toContain('Drop the collection?');
  });

  test('the confirmation goes to the Session, and its answer to the same server', async () => {
    const h = await start('modern');
    const asked: unknown[] = [];
    const session = await h.connect({ capabilities: { elicitation: {} } });
    session.setRequestHandler('elicitation/create', (request) => {
      asked.push(request.params.message);
      return { action: 'accept', content: { confirm: true } };
    });

    const result = await session.callTool({
      name: 'relay_confirm',
      arguments: {},
    });

    expect(asked).toEqual(['Drop the collection?']);
    expect(result.content).toEqual([{ type: 'text', text: 'confirmed' }]);
    // The retry carried the answer and the state, as the server had minted it.
    expect(spy.requestStates).toEqual(['round-1']);
    expect(spy.inputResponses).toEqual([
      { confirm: { action: 'accept', content: { confirm: true } } },
    ]);
    // Both legs told the server what the Session can do.
    expect(spy.capabilities).toEqual([
      { elicitation: {} },
      { elicitation: {} },
    ]);
  });

  test('a refusal of the Session reaches the server as such', async () => {
    const h = await start('modern');
    const session = await h.connect({ capabilities: { elicitation: {} } });
    session.setRequestHandler('elicitation/create', () => ({
      action: 'decline',
    }));
    const result = await session.callTool({
      name: 'relay_confirm',
      arguments: {},
    });
    expect(spy.inputResponses).toEqual([{ confirm: { action: 'decline' } }]);
    expect(result.content).toEqual([{ type: 'text', text: 'declined' }]);
  });

  test('a Session without the capability never sees the request', async () => {
    const h = await start('modern');
    const session = await h.connect();
    const error = await session
      .callTool({ name: 'relay_confirm', arguments: {} })
      .then(
        () => undefined,
        (caught: unknown) => caught as Error,
      );
    expect(error).toBeInstanceOf(Error);
    expect(spy.capabilities).toEqual([{}]);
    expect(spy.requestStates).toEqual([]);
  });

  test('roots and sampling are never relayed, even to a Session that elicits', async () => {
    const h = await start('modern');
    const session = await h.connect({ capabilities: { elicitation: {} } });
    const error = await session
      .callTool({ name: 'relay_ask_roots', arguments: {} })
      .then(
        () => undefined,
        (caught: unknown) => caught as Error,
      );
    expect(error).toBeInstanceOf(Error);
  });

  test('a 2025-11-25 server still has its requests to the client refused', async () => {
    const h = await start('legacy');
    const session = await h.connect({ capabilities: { elicitation: {} } });
    session.setRequestHandler('elicitation/create', () => ({
      action: 'accept',
      content: { confirm: true },
    }));
    await session.callTool({ name: 'relay_ask_client', arguments: {} });
    expect(spy.capabilities.every((seen) => isEmptyObject(seen))).toBe(true);
    expect(spy.clientAnswers[0]).not.toBe('answered');
  });
});

describe('a tool listed in confirmTools', () => {
  const guarded = { confirmTools: ['confirm'] };
  const refusal = (promise: Promise<unknown>) =>
    promise.then(
      () => {
        throw new Error('the call was not refused');
      },
      (caught: unknown) => caught as Error & { data?: unknown },
    );

  test('is refused by the Gateway to a Session without elicitation, and never reaches the server', async () => {
    const h = await start('modern', undefined, guarded);
    const session = await h.connect();

    const error = await refusal(
      session.callTool({ name: 'relay_confirm', arguments: {} }),
    );

    expect(error.data).toEqual({ errorCode: 'confirmation_required' });
    expect(error.message).toContain('elicitation');
    // `observe` runs on every call of `confirm`: none came.
    expect(spy.metaKeys).toEqual([]);
    const line = h.logs.find(
      (entry) => entry.event === 'tool.call' && entry.tool === 'relay_confirm',
    );
    expect(line).toMatchObject({
      level: 'info',
      server: 'relay',
      outcome: 'confirmation_refused',
      errorCode: 'confirmation_required',
    });
  });

  test('leaves the other tools of the same server to the same Session', async () => {
    const h = await start('modern', undefined, guarded);
    const session = await h.connect();
    const result = await session.callTool({
      name: 'relay_steps',
      arguments: {},
    });
    expect(result.content).toEqual([{ type: 'text', text: 'done' }]);
  });

  test('still asks a Session that declares elicitation, which may accept', async () => {
    const h = await start('modern', undefined, guarded);
    const session = await h.connect({ capabilities: { elicitation: {} } });
    const asked: unknown[] = [];
    session.setRequestHandler('elicitation/create', (request) => {
      asked.push(request.params.message);
      return { action: 'accept', content: { confirm: true } };
    });

    const result = await session.callTool({
      name: 'relay_confirm',
      arguments: {},
    });

    expect(asked).toEqual(['Drop the collection?']);
    expect(result.content).toEqual([{ type: 'text', text: 'confirmed' }]);
  });

  test('is refused on a 2025-11-25 server, which cannot ask even a Session that elicits', async () => {
    const h = await start('legacy', undefined, guarded);
    const session = await h.connect({ capabilities: { elicitation: {} } });

    const error = await refusal(
      session.callTool({ name: 'relay_confirm', arguments: {} }),
    );

    expect(error.data).toEqual({ errorCode: 'confirmation_required' });
    expect(spy.metaKeys).toEqual([]);
    const line = h.logs.find(
      (entry) => entry.event === 'tool.call' && entry.tool === 'relay_confirm',
    );
    expect(line?.outcome).toBe('confirmation_refused');
  });
});

function isEmptyObject(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).length === 0
  );
}
