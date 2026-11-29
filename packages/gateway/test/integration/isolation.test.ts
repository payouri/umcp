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

// Pinned by digest, so the launch does not ask a registry for the tag (8.8).
const dockerEntry = {
  command: 'docker',
  args: ['run', '-m', '128m', `img@sha256:${'0'.repeat(64)}`],
  memoryMax: '256M',
};

test('a docker entry gets its memoryMax in -m and raises no memory_max_ignored, whatever the mode', async () => {
  harness = await startHarness({ d: dockerEntry }, { docker: echoProgram });
  const client = await harness.connect();
  await client.callTool({ name: 'd_echo_twice', arguments: { text: 'a' } });
  const args = harness.platform.spawned[0]?.args ?? [];
  expect(args.slice(args.indexOf('-m'), args.indexOf('-m') + 2)).toEqual([
    '-m',
    '256M',
  ]);
  expect(args).not.toContain('128m');
  const codes = harness.gateway.problems().map((p) => p.code);
  expect(codes).not.toContain('memory_max_ignored');
  expect(codes).toContain('docker_memory_replaced');
});

/** The `--name` the last container of the harness was launched with. */
const launchedName = () => {
  const args = harness?.platform.spawned.at(-1)?.args ?? [];
  return args[args.indexOf('--name') + 1] as string;
};

/** `docker inspect` of the launched container answers `pid`, any other call nothing. */
const inspectPid = (args: readonly string[], pid: number) => ({
  code: 0,
  output:
    args[0] === 'inspect' && args.at(-1) === launchedName() ? `${pid}\n` : '',
});

test('/health shows the RAM of a container, read in its cgroup, and says it counts the page cache', async () => {
  harness = await startHarness(
    { d: dockerEntry },
    { docker: echoProgram },
    {
      platform: {
        run: (o) => inspectPid(o.args, 4242),
        containerMemory: { 4242: 90 * MIB },
      },
    },
  );
  const client = await harness.connect();
  await client.callTool({ name: 'd_echo_twice', arguments: { text: 'a' } });
  const body = await health();
  expect(body.isolation).toBe('process-group');
  expect(body.servers.d?.memory_mib).toBe(90);
  expect(body.servers.d?.memory_includes_page_cache).toBe(true);
});

test('an entry is a container for /health as it was launched, once its variables are expanded', async () => {
  // Written, `${DOCKER}` is no docker: launched, it is.
  harness = await startHarness(
    {
      d: {
        command: `\${DOCKER}`,
        args: ['run', `img@sha256:${'0'.repeat(64)}`],
        env: { DOCKER: 'docker' },
      },
    },
    { docker: echoProgram },
    {
      platform: {
        run: (o) => inspectPid(o.args, 4343),
        containerMemory: { 4343: 70 * MIB },
      },
    },
  );
  const client = await harness.connect();
  await client.callTool({ name: 'd_echo_twice', arguments: { text: 'a' } });
  const body = await health();
  expect(body.servers.d?.memory_mib).toBe(70);
  expect(body.servers.d?.memory_includes_page_cache).toBe(true);
});

test('a server that is not docker does not claim the page cache', async () => {
  harness = await startHarness({ echo: entry }, undefined, {
    platform: { isolation: 'cgroup' },
  });
  const client = await harness.connect();
  await client.callTool({ name: 'echo_twice', arguments: { text: 'a' } });
  const body = await health();
  expect(body.servers.echo?.memory_includes_page_cache).toBeUndefined();
});

test('in cgroup mode the Gateway caps its own leaf at 1 GiB when it starts', async () => {
  harness = await startHarness({}, {}, { platform: { isolation: 'cgroup' } });
  expect(harness.platform.gatewayMemoryLimits).toEqual([1024 ** 3]);
  expect(
    harness.gateway.problems().map((problem) => problem.code),
  ).not.toContain('gateway_memory_limit_failed');
});

test('in process-group mode no ceiling is written', async () => {
  harness = await startHarness({});
  expect(harness.platform.gatewayMemoryLimits).toEqual([]);
});

test('a ceiling that cannot be written is a Problem and the Gateway still serves', async () => {
  harness = await startHarness({ echo: entry }, undefined, {
    platform: { isolation: 'cgroup', gatewayMemoryLimitError: 'EACCES' },
  });
  expect(
    harness.gateway
      .problems()
      .find((problem) => problem.code === 'gateway_memory_limit_failed'),
  ).toMatchObject({ severity: 'warning', carrier: { kind: 'gateway' } });
  // A degraded but serving Gateway logs a warning, not an error (spec 13).
  expect(
    harness.logs.find((line) => line.event === 'gateway.memory_limit_failed'),
  ).toMatchObject({ level: 'warn' });
  expect((await health()).config.state).toBe('ok');
  const client = await harness.connect();
  const result = await client.callTool({
    name: 'echo_twice',
    arguments: { text: 'a' },
  });
  expect(result.isError).not.toBe(true);
});
