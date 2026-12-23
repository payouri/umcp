import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { ApiError, createClient, healthRoute } from '@umcp/contracts';
import {
  echoMcpServers,
  type RunningBinary,
  SESSION_REVISION,
  startBinary,
} from './harness.ts';
import { umcpBin } from './umcp-bin.ts';

// Needs `bun run build` first (test:e2e does it), or UMCP_BIN.
let binary: RunningBinary;

beforeAll(async () => {
  if (!existsSync(umcpBin())) {
    throw new Error(`no binary at ${umcpBin()}: run "bun run build" first`);
  }
  binary = await startBinary({
    mcpServers: {
      ...echoMcpServers,
      fs: {
        command: 'umcp',
        args: ['modules', 'fs'],
        env: { FS_BASE_URL: 'http://127.0.0.1:1', FS_API_KEY: 'smoke' },
      },
    },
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

// A release sets it for the build and for these tests, on the binary it attaches.
const buildVersion = process.env.UMCP_BUILD_VERSION;
test.skipIf(buildVersion === undefined)(
  '/health gives the version the binary was built with',
  async () => {
    const client = createClient({
      baseUrl: binary.origin,
      token: binary.token,
    });
    expect((await client.call(healthRoute)).version).toBe(buildVersion ?? '');
  },
);

// No delegation here: the fallback of spec section 9.1. The cgroup mode has
// its own job (`test:e2e:cgroup`).
test('/health reports the process-group fallback and no server memory', async () => {
  const client = createClient({ baseUrl: binary.origin, token: binary.token });
  const health = await client.call(healthRoute);
  expect(health.isolation).toBe('process-group');
  // /proc gives the PSS on Linux; macOS has none, and /health leaves it out.
  if (process.platform === 'linux') {
    expect(health.memory.gateway_pss_mib).toBeGreaterThan(0);
  } else {
    expect(health.memory.gateway_pss_mib).toBeUndefined();
  }
  expect(health.memory.servers_mib).toBeUndefined();
  expect(health.servers.echo?.memory_mib).toBeUndefined();
});

test('/health demands the bearer', async () => {
  const client = createClient({ baseUrl: binary.origin, token: 'wrong' });
  const error = await client.call(healthRoute).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect((error as ApiError).status).toBe(401);
});

test('an MCP session lists and calls a tool of the aggregated server', async () => {
  const client = new Client(
    { name: 'e2e', version: '1.0.0' },
    SESSION_REVISION,
  );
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

test('the Gateway launches its own fs Module by relaunching the binary', async () => {
  const client = new Client(
    { name: 'e2e', version: '1.0.0' },
    SESSION_REVISION,
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${binary.origin}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${binary.token}` } },
    }),
  );
  try {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name)).toContain('fs_list_directory');
    const result = await client.callTool({
      name: 'fs_list_directory',
      arguments: { path: '/' },
    });
    expect(result.isError).toBe(true);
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

test('the index carries a CSP that allows only its own origin', async () => {
  const index = await (await fetch(`${binary.origin}/ui/`)).text();
  expect(index).toMatch(
    /http-equiv="Content-Security-Policy"[^>]*content="default-src 'self'"/,
  );
});

// Without a declared icon, the browser asks `/favicon.ico` on every load and
// gets the 401 of the guard, which demands a bearer on every route.
test('the index declares its own icon, served with no bearer', async () => {
  const index = await (await fetch(`${binary.origin}/ui/`)).text();
  const icon = /<link rel="icon"[^>]*href="([^"]+)"/.exec(index)?.[1];
  if (icon === undefined) {
    throw new Error(`the index declares no icon:\n${index}`);
  }
  const response = await fetch(`${binary.origin}${icon}`);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toContain('image/svg+xml');
});

test('the index brings a compiled Tailwind sheet and a front without zod-openapi', async () => {
  const index = await (await fetch(`${binary.origin}/ui/`)).text();
  const css = /href="([^"]+\.css)"/.exec(index)?.[1];
  const js = /src="([^"]+\.js)"/.exec(index)?.[1];
  if (css === undefined || js === undefined) {
    throw new Error(`the index links no sheet or script:\n${index}`);
  }

  const sheet = await (await fetch(`${binary.origin}${css}`)).text();
  expect(sheet).toContain('.max-w-5xl');
  expect(sheet).toMatch(/background-color:\s*var\(--card\)/);
  expect(sheet).not.toContain('@theme');
  expect(sheet).not.toContain('@tailwind');

  const script = await (await fetch(`${binary.origin}${js}`)).text();
  expect(script).toContain('/api/state');
  expect(script).not.toContain('OpenAPIHono');
  expect(script).not.toContain('zod-openapi');
});

test('the toasts are styled by the sheet, since the CSP refuses the style tag sonner would add', async () => {
  const index = await (await fetch(`${binary.origin}/ui/`)).text();
  const css = /href="([^"]+\.css)"/.exec(index)?.[1];
  const js = /src="([^"]+\.js)"/.exec(index)?.[1];
  if (css === undefined || js === undefined) {
    throw new Error(`the index links no sheet or script:\n${index}`);
  }

  const sheet = await (await fetch(`${binary.origin}${css}`)).text();
  expect(sheet.includes('[data-sonner-toaster]')).toBe(true);
  const script = await (await fetch(`${binary.origin}${js}`)).text();
  expect(script.includes('[data-sonner-toaster]')).toBe(false);
});

test('opening a dialog or a list adds no style tag, which the CSP would refuse', async () => {
  const index = await (await fetch(`${binary.origin}/ui/`)).text();
  const js = /src="([^"]+\.js)"/.exec(index)?.[1];
  if (js === undefined) throw new Error(`the index links no script:\n${index}`);

  const script = await (await fetch(`${binary.origin}${js}`)).text();
  // The scroll lock of Radix is there, without the code that fills its tag.
  expect(script.includes('data-scroll-locked')).toBe(true);
  expect(script.includes('styleSheet.cssText')).toBe(false);
});

test('the pulse of a working control stops under prefers-reduced-motion', async () => {
  const index = await (await fetch(`${binary.origin}/ui/`)).text();
  const css = /href="([^"]+\.css)"/.exec(index)?.[1];
  if (css === undefined) throw new Error(`the index links no sheet:\n${index}`);

  const sheet = await (await fetch(`${binary.origin}${css}`)).text();
  expect(sheet.includes('data-working\\:motion-reduce\\:animate-none')).toBe(
    true,
  );
});

// Bun would inline a font this small into the sheet as a data: URI, which the
// CSP refuses: the front declares its faces from script (src/fonts.ts).
test('the Gateway serves the fonts itself, with no bearer and no call outside', async () => {
  const index = await (await fetch(`${binary.origin}/ui/`)).text();
  const css = /href="([^"]+\.css)"/.exec(index)?.[1];
  const js = /src="([^"]+\.js)"/.exec(index)?.[1];
  if (css === undefined || js === undefined) {
    throw new Error(`the index links no sheet or script:\n${index}`);
  }

  const sheet = await (await fetch(`${binary.origin}${css}`)).text();
  expect(sheet).toContain('Spline Sans');
  expect(sheet).toContain('Spline Sans Mono');
  expect(sheet).not.toMatch(/url\(\s*["']?(data:|https?:|\/\/)/);

  const script = await (await fetch(`${binary.origin}${js}`)).text();
  const paths = [...script.matchAll(/"(\/[\w-]+\.woff2)"/g)].map((m) => m[1]);
  expect(paths).toHaveLength(4);
  for (const path of paths) {
    const response = await fetch(`${binary.origin}${path}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('font/woff2');
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(10_000);
  }

  // The OFL asks for its text to be served with the fonts.
  const licences = [...script.matchAll(/"(\/[\w-]+\.txt)"/g)].map((m) => m[1]);
  expect(licences).toHaveLength(2);
  for (const path of licences) {
    const response = await fetch(`${binary.origin}${path}`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain(
      'SIL OPEN FONT LICENSE Version 1.1',
    );
  }
});
