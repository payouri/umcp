import { afterEach, expect, test } from 'bun:test';
import { healthRoute } from '@umcp/contracts';
import { createFakePlatform } from '@umcp/platform';
import { createGateway } from '../../src/index.ts';
import { PORT, startHarness, TOKEN } from './helpers.ts';

let harness: Awaited<ReturnType<typeof startHarness>> | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const get = (path: string, token?: string) =>
  harness?.gateway.fetch(
    new Request(`http://127.0.0.1:${PORT}${path}`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
      redirect: 'manual',
    }),
  ) as Promise<Response>;

test('/health answers 200 with a body that matches its contract', async () => {
  harness = await startHarness({});
  const response = await get('/health', TOKEN);
  expect(response.status).toBe(200);
  const schema = healthRoute.responses[200].content['application/json'].schema;
  expect(schema.parse(await response.json()).status).toBe('ok');
});

test('/health is behind the bearer', async () => {
  harness = await startHarness({});
  expect((await get('/health')).status).toBe(401);
  expect((await get('/health', 'nope')).status).toBe(401);
});

test('/ redirects to /ui/, behind the bearer', async () => {
  harness = await startHarness({});
  const response = await get('/', TOKEN);
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe('/ui/');
});

test('/health is degraded until start has finished', async () => {
  const gateway = createGateway({
    platform: createFakePlatform({}),
    port: PORT,
    env: { UMCP_TOKEN: TOKEN, PATH: '/bin', XDG_CONFIG_HOME: '/nonexistent' },
    write: () => {},
  });
  const health = async () =>
    gateway.fetch(
      new Request(`http://127.0.0.1:${PORT}/health`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      }),
    );
  expect(((await (await health()).json()) as { status: string }).status).toBe(
    'degraded',
  );
  await gateway.start();
  expect(((await (await health()).json()) as { status: string }).status).toBe(
    'ok',
  );
  await gateway.stop();
});
