import { afterEach, expect, test } from 'bun:test';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import {
  type Client,
  createClient,
  restartServerRoute,
  serverErrorsRoute,
  stateRoute,
} from '@umcp/contracts';
import type { FakeProgram } from '@umcp/platform';
import { PORT, startHarness, TOKEN, urlOf } from './helpers.ts';

let harness: Awaited<ReturnType<typeof startHarness>> | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const clientOf = (token = TOKEN): Client =>
  createClient({
    token,
    fetch: Object.assign(
      (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
        (harness as NonNullable<typeof harness>).gateway.fetch(
          new Request(`http://127.0.0.1:${PORT}${urlOf(input)}`, init),
        ),
      { preconnect: () => {} },
    ),
  });

let release: () => void = () => {};

/** A Module-like server: it raises alerts, and has a tool that waits to be released. */
const program: FakeProgram = ({ stdin, stdout }) => {
  const server = new McpServer(
    { name: 'fs', version: '1.0.0' },
    { capabilities: { logging: {} } },
  );
  const say = (level: 'error' | 'warning' | 'critical', data: unknown) =>
    server.sendLoggingMessage({ level, logger: 'fs', data });
  server.registerTool('boom', { description: 'Raises an alert.' }, async () => {
    await say('error', { module: 'fs', reason: 'auth_rejected' });
    await say('warning', 'only a warning');
    await say('critical', 'disk on fire');
    return { isError: true, content: [{ type: 'text', text: 'rejected' }] };
  });
  server.registerTool('slow', { description: 'Waits.' }, async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return { content: [{ type: 'text', text: 'done' }] };
  });
  return server.connect(new StdioServerTransport(stdin, stdout));
};

test('an error notification becomes a numbered Runtime error, and a warning does not', async () => {
  harness = await startHarness(
    { fs: { command: 'fs-server' } },
    {
      'fs-server': program,
    },
  );
  const client = clientOf();
  expect(await client.call(stateRoute)).toMatchObject({
    servers: { fs: { last_error_seq: 0 } },
  });

  const session = await harness.connect();
  await session.callTool({ name: 'fs_boom', arguments: {} });

  const all = await client.call(serverErrorsRoute, { params: { name: 'fs' } });
  expect(all.last_seq).toBe(2);
  expect(all.errors.map(({ seq, level }) => [seq, level])).toEqual([
    [1, 'error'],
    [2, 'critical'],
  ]);
  expect(all.errors[0]?.alert).toEqual({
    module: 'fs',
    reason: 'auth_rejected',
  });
  expect(all.errors[1]?.alert).toBeUndefined();
  expect(all.errors[1]?.message).toBe('disk on fire');

  const later = await client.call(serverErrorsRoute, {
    params: { name: 'fs' },
    query: { since: '1' },
  });
  expect(later.errors.map(({ seq }) => seq)).toEqual([2]);

  const state = await client.call(stateRoute);
  expect(state.servers.fs?.last_error_seq).toBe(2);
  expect(state.servers.fs?.last_error_at).toBe(all.errors[1]?.at);
});

test('the errors of an unknown name are a 404, and a known entry with none gives an empty list', async () => {
  harness = await startHarness(
    { fs: { command: 'fs-server' } },
    {
      'fs-server': program,
    },
  );
  const client = clientOf();
  const empty = await client.call(serverErrorsRoute, {
    params: { name: 'fs' },
  });
  expect(empty).toEqual({ errors: [], last_seq: 0 });
  expect(
    await client
      .call(serverErrorsRoute, { params: { name: 'ghost' } })
      .catch((e: unknown) => e),
  ).toMatchObject({ status: 404 });
  expect(
    await clientOf('nope')
      .call(serverErrorsRoute, { params: { name: 'fs' } })
      .catch((e: unknown) => e),
  ).toMatchObject({ status: 401 });
});

test('/api/state shows the Snapshot and the calls in flight with their Jeton, tool and duration', async () => {
  harness = await startHarness(
    { fs: { command: 'fs-server' } },
    {
      'fs-server': program,
    },
  );
  const client = clientOf();
  const idle = (await client.call(stateRoute)).servers.fs;
  expect(idle?.calls).toEqual([]);
  expect(idle?.snapshot?.tools.map(({ name }) => name).sort()).toEqual([
    'boom',
    'slow',
  ]);
  expect(idle?.snapshot?.at).toMatch(/^\d{4}-/);

  const session = await harness.connect();
  const call = session.callTool({ name: 'fs_slow', arguments: {} });
  await harness.platform.advance(1);
  let busy = (await client.call(stateRoute)).servers.fs;
  for (let i = 0; i < 50 && busy?.calls.length === 0; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    busy = (await client.call(stateRoute)).servers.fs;
  }
  expect(busy?.calls).toHaveLength(1);
  expect(busy?.calls[0]).toMatchObject({ token: 'test', tool: 'slow' });
  expect(busy?.in_flight).toBe(1);

  release();
  await call;
  expect((await client.call(stateRoute)).servers.fs?.calls).toEqual([]);
});

test('the sequence goes on after the server is restarted', async () => {
  harness = await startHarness(
    { fs: { command: 'fs-server' } },
    {
      'fs-server': program,
    },
  );
  const client = clientOf();
  const session = await harness.connect();
  await session.callTool({ name: 'fs_boom', arguments: {} });
  await client.call(restartServerRoute, { params: { name: 'fs' } });
  await session.callTool({ name: 'fs_boom', arguments: {} });
  const after = await client.call(serverErrorsRoute, {
    params: { name: 'fs' },
  });
  expect(after.last_seq).toBe(4);
});
