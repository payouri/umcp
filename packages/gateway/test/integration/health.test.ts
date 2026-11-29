import { afterEach, expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Health, healthRoute } from '@umcp/contracts';
import { createFakePlatform } from '@umcp/platform';
import { createGateway } from '../../src/index.ts';
import { unreachableImages } from '../fake-images.ts';
import {
  echoProgram,
  PORT,
  seedToken,
  startHarness,
  TOKEN,
  TOKEN_NAME,
} from './helpers.ts';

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

/** A Gateway over a Config file with the given text, not yet started. */
async function gatewayOver(text: string | undefined) {
  const dir = await mkdtemp(join(tmpdir(), 'umcp-health-'));
  await mkdir(join(dir, 'universal-mcp'));
  if (text !== undefined) {
    await writeFile(join(dir, 'universal-mcp', 'config.jsonc'), text);
  }
  const platform = createFakePlatform({ 'echo-server': echoProgram });
  const env = {
    PATH: '/bin',
    XDG_CONFIG_HOME: dir,
    XDG_STATE_HOME: dir,
    XDG_DATA_HOME: dir,
  };
  await seedToken(platform, env, TOKEN_NAME, TOKEN);
  const gateway = createGateway({
    platform,
    images: unreachableImages,
    port: PORT,
    env,
    write: () => {},
  });
  const healthResponse = () =>
    gateway.fetch(
      new Request(`http://127.0.0.1:${PORT}/health`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      }),
    );
  const health = async () => (await healthResponse()).json() as Promise<Health>;
  return {
    gateway,
    health,
    healthResponse,
    dir,
    cleanup: async () => {
      await gateway.stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

test('/health answers 503 until the Vault is open, then ok', async () => {
  const over = await gatewayOver('{}');
  expect((await over.healthResponse()).status).toBe(503);
  await over.gateway.start();
  expect((await over.health()).status).toBe('ok');
  await over.cleanup();
});

test('/health is degraded on a Config in error, and the Gateway still starts', async () => {
  const over = await gatewayOver('{ "mcpServers": ');
  await over.gateway.start();
  const body = await over.health();
  expect(body.status).toBe('degraded');
  expect(body.config.state).toBe('error');
  expect(body.config.line).toBe(1);
  expect(body.config.column).toBeGreaterThan(1);
  expect(body.servers).toEqual({});
  expect(over.gateway.problems().map((p) => p.code)).toEqual([
    'config_unreadable',
  ]);
  await over.cleanup();
});

test('/health is degraded on an invalid server, and the others stay available', async () => {
  const over = await gatewayOver(
    JSON.stringify({
      mcpServers: {
        broken: { type: 'http', command: 'echo-server' },
        echo: { command: 'echo-server' },
        off: { command: 'echo-server', disabled: true },
      },
    }),
  );
  await over.gateway.start();
  await over.gateway.settled();
  const body = await over.health();
  expect(body.status).toBe('degraded');
  expect(body.config.state).toBe('ok');
  expect(body.servers.broken?.state).toBe('invalid');
  // Discovered, then asleep until a call: sleeping is no fault.
  expect(body.servers.echo?.state).toBe('sleeping');
  expect(body.servers.off?.state).toBe('disabled');
  expect(over.gateway.problems().map((p) => [p.code, p.carrier.name])).toEqual([
    ['entry_invalid', 'broken'],
  ]);
  await over.cleanup();
});

test('a server that fails to start is crashed, with a Discovery Problem', async () => {
  const over = await gatewayOver(
    JSON.stringify({ mcpServers: { ghost: { command: 'not-a-program' } } }),
  );
  await over.gateway.start();
  await over.gateway.settled();
  const body = await over.health();
  expect(body.servers.ghost?.state).toBe('crashed');
  expect(body.servers.ghost?.crashes).toBe(1);
  expect(body.status).toBe('ok');
  expect(over.gateway.problems().map((p) => p.code)).toContain(
    'discovery_failed',
  );
  await over.cleanup();
});

test('start writes config.schema.json next to the Config', async () => {
  const over = await gatewayOver('{}');
  await over.gateway.start();
  const schema = JSON.parse(
    await readFile(
      join(over.dir, 'universal-mcp', 'config.schema.json'),
      'utf8',
    ),
  ) as { properties: Record<string, unknown> };
  expect(Object.keys(schema.properties)).toContain('settings');
  await over.cleanup();
});
