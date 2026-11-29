import { afterEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { createBunPlatform, type HttpServer } from '@umcp/platform';
import { createGateway, type Gateway } from '../../src/index.ts';
import { unreachableImages } from '../fake-images.ts';
import { SESSION_REVISION, seedToken } from './helpers.ts';

// The whole chain on real sockets and a real child process.
const fixture = join(import.meta.dir, '../fixtures/echo-server.ts');
const TOKEN = 'real-token';

let cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const step of cleanup.reverse()) await step();
  cleanup = [];
});

async function boot(): Promise<{
  url: URL;
  gateway: Gateway;
  lines: string[];
}> {
  const dir = await mkdtemp(join(tmpdir(), 'umcp-real-'));
  cleanup.push(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'universal-mcp'));
  await writeFile(
    join(dir, 'universal-mcp', 'config.jsonc'),
    JSON.stringify({
      mcpServers: { echo: { command: process.execPath, args: [fixture] } },
    }),
  );

  const platform = createBunPlatform({ env: { XDG_DATA_HOME: dir } });
  // A free port: the Host guard is bound to the port the Gateway listens on.
  const probe = await platform.serve({
    port: 0,
    hostname: '127.0.0.1',
    fetch: () => new Response(),
  });
  const port = probe.port;
  await probe.stop();

  const lines: string[] = [];
  const env = {
    XDG_CONFIG_HOME: dir,
    XDG_STATE_HOME: dir,
    XDG_DATA_HOME: dir,
    PATH: process.env.PATH,
  };
  await seedToken(platform, env, 'real', TOKEN);
  const gateway = createGateway({
    platform,
    images: unreachableImages,
    port,
    env,
    write: (line) => lines.push(line),
  });
  const http: HttpServer = await platform.serve({
    port,
    hostname: '127.0.0.1',
    fetch: gateway.fetch,
  });
  cleanup.push(() => http.stop());
  cleanup.push(() => gateway.stop());
  await gateway.start();
  // The first start discovers the entry: its tools are known once that ends.
  await gateway.settled();
  return { url: new URL(`http://127.0.0.1:${port}/mcp`), gateway, lines };
}

const session = async (url: URL) => {
  const client = new Client(
    { name: 'real-session', version: '1.0.0' },
    SESSION_REVISION,
  );
  await client.connect(
    new StreamableHTTPClientTransport(url, {
      requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
    }),
  );
  cleanup.push(() => client.close());
  return client;
};

describe('the Gateway on a real port', () => {
  test('two Sessions share one server process', async () => {
    const { url } = await boot();
    const [first, second] = [await session(url), await session(url)];
    const pids = await Promise.all(
      [first, second].map((client) =>
        client.callTool({ name: 'echo_pid', arguments: {} }),
      ),
    );
    expect(pids[0]?.content).toEqual(pids[1]?.content);
    const result = await first.callTool({
      name: 'echo_echo',
      arguments: { text: 'over http' },
    });
    expect(result.content).toEqual([{ type: 'text', text: 'over http' }]);
  });

  test('refuses a foreign Host with 403 and an unknown bearer with 401', async () => {
    const { url, lines } = await boot();
    const wrongHost = await fetch(url, {
      method: 'POST',
      headers: { host: 'evil.example', authorization: `Bearer ${TOKEN}` },
    });
    expect(wrongHost.status).toBe(403);
    const noBearer = await fetch(url, { method: 'POST' });
    expect(noBearer.status).toBe(401);
    expect(lines.filter((line) => line.startsWith('<4>'))).toHaveLength(2);
  });

  test('stopping the Gateway stops the server process', async () => {
    const { url, gateway } = await boot();
    const client = await session(url);
    const result = await client.callTool({ name: 'echo_pid', arguments: {} });
    const pid = Number((result.content as Array<{ text: string }>)[0]?.text);
    expect(() => process.kill(pid, 0)).not.toThrow();
    await gateway.stop('test');
    for (let i = 0; i < 100; i++) {
      try {
        process.kill(pid, 0);
      } catch {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    throw new Error('the server process is still running');
  });
});
