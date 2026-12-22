import { afterEach, expect, test } from 'bun:test';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import {
  type Client,
  createClient,
  healthRoute,
  restartServerRoute,
  stateRoute,
  stopServerRoute,
} from '@umcp/contracts';
import type { FakeProgram } from '@umcp/platform';
import { echoProgram, PORT, startHarness, TOKEN, urlOf } from './helpers.ts';

let harness: Awaited<ReturnType<typeof startHarness>> | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const SECOND = 1000;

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

test('/api/state gives the default Profile of the Config, and nothing when it sets none', async () => {
  harness = await startHarness(
    { echo: { command: 'echo-server' } },
    { 'echo-server': echoProgram },
    {
      configText: JSON.stringify({
        mcpServers: { echo: { command: 'echo-server' } },
        profiles: { workspace: ['echo'] },
        defaultProfile: { name: 'workspace', enabled: true },
      }),
    },
  );
  const state = await clientOf().call(stateRoute);
  expect(state.default_profile).toEqual({ name: 'workspace', enabled: true });

  await harness.close();
  harness = await startHarness({ echo: { command: 'echo-server' } });
  const bare = await clientOf().call(stateRoute);
  expect(bare.default_profile).toBeUndefined();
});

test('/api/state carries the boot id, the Problems and each server, and agrees with /health', async () => {
  harness = await startHarness(
    {
      echo: { command: 'echo-server' },
      off: { command: 'echo-server', disabled: true },
      bad: { command: 'echo-server', env: { KEY: `\${secret:bad/KEY}` } },
    },
    { 'echo-server': echoProgram },
  );
  const client = clientOf();
  const state = await client.call(stateRoute);

  expect(state.boot_id).not.toBe('');
  expect(state.servers.echo).toMatchObject({
    state: 'sleeping',
    last_error_seq: 0,
  });
  expect(state.servers.off?.state).toBe('disabled');
  expect(state.servers.bad?.state).toBe('config_missing');
  expect(state.problems).toEqual(harness.gateway.problems());
  expect(state.problems.map((p) => p.code)).toContain('config_missing');

  const health = healthRoute.responses[200].content[
    'application/json'
  ].schema.parse(
    await (
      await harness.gateway.fetch(
        new Request(`http://127.0.0.1:${PORT}/health`, {
          headers: { authorization: `Bearer ${TOKEN}` },
        }),
      )
    ).json(),
  );
  const {
    last_error_seq: _seq,
    calls: _calls,
    snapshot: _snapshot,
    ...echo
  } = state.servers.echo as NonNullable<(typeof state.servers)[string]>;
  expect(echo).toEqual(health.servers.echo as NonNullable<typeof echo>);
  expect(state.config).toEqual(health.config);

  expect((await client.call(stateRoute)).boot_id).toBe(state.boot_id);
});

test('/api/state is behind the bearer', async () => {
  harness = await startHarness({});
  const error = await clientOf('nope')
    .call(stateRoute)
    .catch((e: unknown) => e);
  expect(error).toMatchObject({ status: 401 });
});

test('restart takes a failed server out of failure, and stop puts a running one to sleep', async () => {
  harness = await startHarness({ echo: { command: 'echo-server' } });
  const client = clientOf();
  const session = await harness.connect();
  const crash = async () => {
    const call = session.callTool({ name: 'echo_crash', arguments: {} }).then(
      () => undefined,
      () => undefined,
    );
    await harness?.platform.advance(30 * SECOND);
    await call;
  };
  for (let i = 0; i < 5; i++) await crash();
  expect((await client.call(stateRoute)).servers.echo?.state).toBe('failed');

  const restarted = await client.call(restartServerRoute, {
    params: { name: 'echo' },
  });
  expect(restarted.state).toBe('sleeping');
  const after = (await client.call(stateRoute)).servers.echo;
  expect(after?.state).toBe('sleeping');
  expect(after?.crashes).toBe(0);

  await session.callTool({ name: 'echo_echo', arguments: { text: 'x' } });
  expect((await client.call(stateRoute)).servers.echo?.state).toBe('running');
  const stopped = await client.call(stopServerRoute, {
    params: { name: 'echo' },
  });
  expect(stopped.state).toBe('sleeping');
  expect((await client.call(stateRoute)).servers.echo?.state).toBe('sleeping');
});

test('restart and stop answer 404 for a name that is not a launchable server', async () => {
  harness = await startHarness({
    off: { command: 'echo-server', disabled: true },
  });
  const client = clientOf();
  for (const route of [restartServerRoute, stopServerRoute]) {
    for (const name of ['ghost', 'off']) {
      const error = await client
        .call(route, { params: { name } })
        .catch((e: unknown) => e);
      expect(error).toMatchObject({ status: 404 });
    }
  }
});

test('/api/state carries the annotations a server declares on its tools, and nothing else', async () => {
  const annotated: FakeProgram = ({ stdin, stdout }) => {
    const server = new McpServer({ name: 'ann', version: '1.0.0' });
    const reply = () => ({ content: [{ type: 'text' as const, text: 'ok' }] });
    server.registerTool('peek', { annotations: { readOnlyHint: true } }, reply);
    server.registerTool(
      'wipe',
      { annotations: { readOnlyHint: false, destructiveHint: true } },
      reply,
    );
    server.registerTool(
      'title_only',
      { annotations: { title: 'Only a title' } },
      reply,
    );
    server.registerTool('bare', {}, reply);
    return server.connect(new StdioServerTransport(stdin, stdout));
  };
  harness = await startHarness(
    { ann: { command: 'ann-server' } },
    { 'ann-server': annotated },
  );
  const tools = (await clientOf().call(stateRoute)).servers.ann?.snapshot
    ?.tools;
  const byName = Object.fromEntries(
    (tools ?? []).map(({ name, ...hints }) => [name, hints]),
  );
  expect(byName).toEqual({
    peek: { readOnlyHint: true },
    wipe: { readOnlyHint: false, destructiveHint: true },
    title_only: {},
    bare: {},
  });
});
