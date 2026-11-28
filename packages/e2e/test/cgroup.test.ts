import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { createClient, healthRoute } from '@umcp/contracts';
import {
  echoMcpServers,
  hogMcpServers,
  type RunningBinary,
  SESSION_REVISION,
  startBinary,
} from '../src/harness.ts';
import { umcpBin } from '../src/umcp-bin.ts';

// The cgroup mode of spec section 9.1. It only runs inside a unit that
// delegates, because the binary inherits the cgroup of this process:
//
//   systemd-run --pipe --wait -p Delegate=yes -p DelegateSubgroup=gateway \
//     bun test ./test
//
// `test:e2e:cgroup` does it with `sudo`; a user manager works too.
const selfLeaf = readFileSync('/proc/self/cgroup', 'utf8')
  .split('\n')
  .find((line) => line.startsWith('0::'))
  ?.slice(3);
if (selfLeaf === undefined || !selfLeaf.endsWith('/gateway')) {
  throw new Error(
    `this test belongs under "systemd-run -p Delegate=yes -p DelegateSubgroup=gateway" (cgroup is ${selfLeaf})`,
  );
}
const unitDir = join('/sys/fs/cgroup', dirname(selfLeaf));
const serverCgroups = () =>
  readdirSync(unitDir).filter((name) => name.startsWith('srv-'));

let binary: RunningBinary;

beforeAll(() => {
  if (!existsSync(umcpBin())) {
    throw new Error(`no binary at ${umcpBin()}: run "bun run build" first`);
  }
});
afterAll(async () => {
  await binary?.stop();
});

async function session(origin: string, token: string): Promise<Client> {
  const client = new Client(
    { name: 'e2e-cgroup', version: '1.0.0' },
    SESSION_REVISION,
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }),
  );
  return client;
}

async function waitFor(check: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!check()) {
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await sleep(50);
  }
}

test('servers live in sibling sub-cgroups, are measured, and a stop leaves none', async () => {
  binary = await startBinary({
    mcpServers: { ...echoMcpServers, ...hogMcpServers('256M') },
  });
  const api = createClient({ baseUrl: binary.origin, token: binary.token });
  const client = await session(binary.origin, binary.token);
  try {
    expect((await api.call(healthRoute)).isolation).toBe('cgroup');

    // The Discovery let both servers sleep: no cgroup is left.
    expect(serverCgroups()).toEqual([]);

    await client.callTool({ name: 'echo_twice', arguments: { text: 'a' } });
    expect(serverCgroups()).toEqual(['srv-echo']);
    const health = await api.call(healthRoute);
    expect(health.memory.gateway_pss_mib).toBeGreaterThan(0);
    expect(health.memory.servers_mib).toBeGreaterThan(0);
    expect(health.servers.echo?.memory_mib).toBeGreaterThan(0);
    expect(health.servers.hog?.memory_mib).toBeUndefined();
  } finally {
    await client.close();
  }
  await binary.stop();
  expect(serverCgroups()).toEqual([]);
});

test('a server over memoryMax dies alone and counts as a crash', async () => {
  binary = await startBinary({
    mcpServers: { ...echoMcpServers, ...hogMcpServers('256M') },
  });
  const api = createClient({ baseUrl: binary.origin, token: binary.token });
  const client = await session(binary.origin, binary.token);
  try {
    await client.callTool({ name: 'echo_twice', arguments: { text: 'a' } });
    const small = await client.callTool({
      name: 'hog_hold',
      arguments: { mib: 20 },
    });
    expect(small.isError).not.toBe(true);

    const big = await client
      .callTool({ name: 'hog_hold', arguments: { mib: 600 } })
      .catch((error: unknown) => error);
    const failed =
      big instanceof Error || (big as { isError?: boolean }).isError === true;
    expect(failed).toBe(true);

    await waitFor(
      () => serverCgroups().every((name) => name !== 'srv-hog'),
      'srv-hog removed',
    );
    const health = await api.call(healthRoute);
    expect(health.servers.hog?.crashes).toBe(1);
    expect(health.servers.hog?.last_crash?.signal).toBe('SIGKILL');
    expect(health.servers.echo?.state).toBe('running');
    const again = await client.callTool({
      name: 'echo_twice',
      arguments: { text: 'b' },
    });
    expect(again.content).toEqual([{ type: 'text', text: 'bb' }]);
  } finally {
    await client.close();
  }
});
