import { afterEach, expect, test } from 'bun:test';
import {
  type Prewarm,
  PrewarmSchema,
  type StopAll,
  StopAllSchema,
} from '@umcp/contracts';
import { type Harness, PORT, startHarness, TOKEN } from './helpers.ts';

const echo = { command: 'echo-server', args: [] };

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const post = (path: string, token: string | null = TOKEN) =>
  harness?.gateway.fetch(
    new Request(`http://127.0.0.1:${PORT}${path}`, {
      method: 'POST',
      headers: token ? { authorization: `Bearer ${token}` } : {},
    }),
  ) as Promise<Response>;

const prewarm = async (): Promise<Prewarm> =>
  PrewarmSchema.parse(await (await post('/api/prewarm')).json());
const stopAll = async (): Promise<StopAll> =>
  StopAllSchema.parse(await (await post('/api/stop-all')).json());

test('both routes are behind the bearer', async () => {
  harness = await startHarness({ echo });
  expect((await post('/api/prewarm', null)).status).toBe(401);
  expect((await post('/api/stop-all', 'nope')).status).toBe(401);
  expect(harness.platform.running).toBe(0);
});

test('prewarm launches every launchable server and answers once each is running', async () => {
  harness = await startHarness({
    echo,
    other: echo,
    off: { ...echo, disabled: true },
  });
  expect(harness.platform.running).toBe(0);
  expect(await prewarm()).toEqual({
    servers: { echo: 'running', other: 'running' },
  });
  expect(harness.platform.running).toBe(2);
});

test('prewarm leaves out a server that lacks a Secret', async () => {
  harness = await startHarness({
    echo,
    needy: { ...echo, env: { TOKEN: `\${secret:needy/TOKEN}` } },
  });
  const { servers } = await prewarm();
  expect(servers).toEqual({ echo: 'running' });
  expect(harness.platform.running).toBe(1);
});

test('a prewarmed server ignores idleTimeout until stop-all, which brings the delay back', async () => {
  harness = await startHarness({ echo }, undefined, {
    settings: { idleTimeout: '1m' },
  });
  const session = await harness.connect();
  await prewarm();
  await session.callTool({ name: 'echo_echo', arguments: { text: 'a' } });
  await harness.platform.advance(10 * 60_000);
  await Promise.resolve();
  expect(harness.platform.running).toBe(1);

  expect(await stopAll()).toEqual({ stopped: ['echo'] });
  expect(harness.platform.running).toBe(0);

  await session.callTool({ name: 'echo_echo', arguments: { text: 'b' } });
  expect(harness.platform.running).toBe(1);
  await harness.platform.advance(60_000);
  await Promise.resolve();
  expect(harness.platform.running).toBe(0);
});

test('stop-all leaves the Gateway serving and the Config untouched', async () => {
  harness = await startHarness({ echo });
  const session = await harness.connect();
  await prewarm();
  await stopAll();
  expect(harness.platform.running).toBe(0);
  expect((await session.listTools()).tools.length).toBeGreaterThan(0);
  const result = await session.callTool({
    name: 'echo_echo',
    arguments: { text: 'still here' },
  });
  expect(result.content).toEqual([{ type: 'text', text: 'still here' }]);
});

test('stop-all with nothing running answers at once', async () => {
  harness = await startHarness({ echo });
  expect(await stopAll()).toEqual({ stopped: [] });
});
