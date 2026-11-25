import { afterEach, expect, test } from 'bun:test';
import type { HttpServer } from '../platform.ts';
import { createBunPlatform } from './index.ts';

const platform = createBunPlatform();
const servers: HttpServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.stop()));
});

const listen = async (port: number) => {
  const server = await platform.serve({
    port,
    hostname: '127.0.0.1',
    fetch: () => new Response('ok'),
  });
  servers.push(server);
  return server;
};

test('serves on the loopback address', async () => {
  const server = await listen(0);
  const response = await fetch(`http://127.0.0.1:${server.port}/`);
  expect(await response.text()).toBe('ok');
});

test('rejects when the port is taken', async () => {
  const first = await listen(0);
  const error = await listen(first.port).then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error).toMatchObject({ code: 'EADDRINUSE' });
});
