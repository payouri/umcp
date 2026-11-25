import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { ApiError, createClient, healthRoute } from '@umcp/contracts';
import { type RunningBinary, startBinary } from './harness.ts';
import { umcpBin } from './umcp-bin.ts';

// The whole chain on the compiled binary: contracts, API, MCP relay and UI.
// It needs `bun run build` first (test:e2e does it), or UMCP_BIN.
const echoServer = join(
  import.meta.dir,
  '../../gateway/test/fixtures/echo-server.ts',
);

let binary: RunningBinary;

beforeAll(async () => {
  if (!existsSync(umcpBin())) {
    throw new Error(`no binary at ${umcpBin()}: run "bun run build" first`);
  }
  binary = await startBinary({
    mcpServers: { echo: { command: process.execPath, args: [echoServer] } },
  });
});
afterAll(async () => {
  await binary?.stop();
});

test('/health answers through the typed client of contracts', async () => {
  const client = createClient({ baseUrl: binary.origin, token: binary.token });
  const health = await client.call(healthRoute);
  expect(health.status).toBe('ok');
  expect(health.version).toMatch(/^\d+\.\d+\.\d+/);
});

test('/health demands the bearer', async () => {
  const client = createClient({ baseUrl: binary.origin, token: 'wrong' });
  const error = await client.call(healthRoute).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).status).toBe(401);
});

test('an MCP session lists and calls a tool of the aggregated server', async () => {
  const client = new Client({ name: 'e2e', version: '1.0.0' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${binary.origin}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${binary.token}` } },
    }),
  );
  try {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toContain('echo_twice');
    const result = await client.callTool({
      name: 'echo_twice',
      arguments: { text: 'ab' },
    });
    expect(result.content).toEqual([{ type: 'text', text: 'abab' }]);
  } finally {
    await client.close();
  }
});

test('/ redirects to /ui/', async () => {
  const response = await fetch(`${binary.origin}/`, {
    redirect: 'manual',
    headers: { authorization: `Bearer ${binary.token}` },
  });
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe('/ui/');
});

test('/ui and /ui/* serve the index, with no bearer', async () => {
  const paths = ['/ui', '/ui/', '/ui/servers/mongo'];
  const bodies = await Promise.all(
    paths.map(async (path) => {
      const response = await fetch(`${binary.origin}${path}`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/html');
      return response.text();
    }),
  );
  expect(new Set(bodies).size).toBe(1);
});

test('the index brings a compiled Tailwind sheet and a front without zod-openapi', async () => {
  const index = await (await fetch(`${binary.origin}/ui/`)).text();
  const css = /href="([^"]+\.css)"/.exec(index)?.[1];
  const js = /src="([^"]+\.js)"/.exec(index)?.[1];
  if (css === undefined || js === undefined) {
    throw new Error(`the index links no sheet or script:\n${index}`);
  }

  const sheet = await (await fetch(`${binary.origin}${css}`)).text();
  // The plugin ran: the utilities of the page exist and no directive is left.
  expect(sheet).toContain('.max-w-md');
  expect(sheet).not.toContain('@theme');
  expect(sheet).not.toContain('@tailwind');

  const script = await (await fetch(`${binary.origin}${js}`)).text();
  expect(script).toContain('/health');
  expect(script).not.toContain('OpenAPIHono');
  expect(script).not.toContain('zod-openapi');
});
