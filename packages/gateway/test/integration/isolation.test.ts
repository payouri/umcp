import { afterEach, expect, test } from 'bun:test';
import { type Health, healthRoute } from '@umcp/contracts';
import { echoProgram, PORT, startHarness, TOKEN } from './helpers.ts';

let harness: Awaited<ReturnType<typeof startHarness>> | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const health = async (): Promise<Health> => {
  const response = await harness?.gateway.fetch(
    new Request(`http://127.0.0.1:${PORT}/health`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    }),
  );
  return healthRoute.responses[200].content['application/json'].schema.parse(
    await response?.json(),
  );
};

const MIB = 1024 * 1024;
const entry = { command: 'echo-server', memoryMax: '512M' };

test('/health tells the isolation the platform detected', async () => {
  harness = await startHarness(
    {},
    {},
    { platform: { isolation: 'cgroup', gatewayPssBytes: 61 * MIB } },
  );
  const body = await health();
  expect(body.isolation).toBe('cgroup');
  expect(body.memory.gateway_pss_mib).toBe(61);
  expect(body.memory.servers_mib).toBe(0);
});

test('without /proc (macOS) /health stays valid and leaves the RAM out', async () => {
  harness = await startHarness({ echo: entry }, undefined, { platform: {} });
  const client = await harness.connect();
  await client.callTool({ name: 'echo_twice', arguments: { text: 'a' } });
  const body = await health();
  expect(body.isolation).toBe('process-group');
  expect(body.memory).toEqual({});
  expect(body.servers.echo?.state).toBe('running');
});

test('in process-group mode no memory of servers is claimed', async () => {
  harness = await startHarness({ echo: entry });
  const client = await harness.connect();
  await client.callTool({ name: 'echo_twice', arguments: { text: 'a' } });
  const body = await health();
  expect(body.isolation).toBe('process-group');
  expect(body.memory.servers_mib).toBeUndefined();
  expect(body.servers.echo?.state).toBe('running');
  expect(body.servers.echo?.memory_mib).toBeUndefined();
});

test('in cgroup mode each server shows its memory and the sum is reported', async () => {
  harness = await startHarness(
    { echo: entry },
    {
      'echo-server': (io) => {
        io.setMemory(180 * MIB);
        return echoProgram(io);
      },
    },
    { platform: { isolation: 'cgroup' } },
  );
  const client = await harness.connect();
  await client.callTool({ name: 'echo_twice', arguments: { text: 'a' } });
  const body = await health();
  expect(body.servers.echo?.memory_mib).toBe(180);
  expect(body.memory.servers_mib).toBe(180);
});

test('the server is placed in srv-<name> with its memoryMax in bytes', async () => {
  harness = await startHarness({ echo: entry }, undefined, {
    platform: { isolation: 'cgroup' },
  });
  expect(harness.platform.spawned[0]?.group).toEqual({
    name: 'echo',
    memoryMaxBytes: 512 * MIB,
  });
});

test('memoryMax raises its Problem in process-group mode only', async () => {
  harness = await startHarness({ echo: entry });
  expect(harness.gateway.problems().map((p) => p.code)).toContain(
    'memory_max_ignored',
  );
  await harness.close();
  harness = await startHarness({ echo: entry }, undefined, {
    platform: { isolation: 'cgroup' },
  });
  expect(harness.gateway.problems().map((p) => p.code)).not.toContain(
    'memory_max_ignored',
  );
});
