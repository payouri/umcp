import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { createClient, healthRoute } from '@umcp/contracts';
import {
  echoMcpServers,
  hogMcpServers,
  SESSION_REVISION,
  TOKEN,
  waitFor,
} from '../src/harness.ts';
import {
  hasUserManager,
  run,
  startTransientUnit,
  type TransientUnit,
  unitProperty,
} from '../src/systemd.ts';
import { umcpBin } from '../src/umcp-bin.ts';

// The memory net of spec sections 9.11 and 15.4: the Gateway writes its own
// `memory.max` on its `gateway` leaf, and a leak ends in an OOM of the Gateway
// alone, then a restart by systemd. The restart needs a unit of its own with
// `Restart=on-failure`, so the test asks the `systemd --user` manager for one
// (`test:e2e:oom`), where `cgroup.test.ts` borrows the cgroup of its runner.
// The ceiling is lowered to the minimum by `settings.gatewayMemoryMax`: a test
// cannot leak a gibibyte on every machine.
const CEILING_BYTES = 256 * 1024 * 1024;
const RESTART_SEC = 3;
const unit = `umcp-e2e-oom-${process.pid}.service`;

const property = (name: string) => unitProperty(unit, name);

/** The directory of the unit's cgroup, once the Gateway runs in its `gateway` leaf. */
const unitDir = async (): Promise<string> =>
  waitFor(async () => {
    const pid = await property('MainPID');
    if (pid === '' || pid === '0') return undefined;
    const leaf = readFileSync(`/proc/${pid}/cgroup`, 'utf8')
      .split('\n')
      .find((line) => line.startsWith('0::'))
      ?.slice(3);
    return leaf?.endsWith('/gateway') === true
      ? join('/sys/fs/cgroup', dirname(leaf))
      : undefined;
  }, 'the Gateway in its leaf');

const oomKills = (dir: string): number => {
  const events = readFileSync(join(dir, 'memory.events'), 'utf8');
  return Number(/^oom_kill (\d+)$/m.exec(events)?.[1] ?? 0);
};

let running: TransientUnit;
let origin: string;

beforeAll(async () => {
  if (!existsSync(umcpBin())) {
    throw new Error(`no binary at ${umcpBin()}: run "bun run build" first`);
  }
  if (!(await hasUserManager())) {
    throw new Error('this test needs a systemd --user manager');
  }
  running = await startTransientUnit({
    unit,
    mcpServers: { ...echoMcpServers, ...hogMcpServers('256M') },
    shippedSandbox: true,
    properties: [
      'Type=exec',
      'Delegate=yes',
      'DelegateSubgroup=gateway',
      'Restart=on-failure',
      `RestartSec=${RESTART_SEC}s`,
      'KillMode=mixed',
    ],
    settings: { gatewayMemoryMax: '256M' },
  });
  origin = running.origin;
});

afterAll(async () => {
  await running?.stop();
});

test('a Gateway pushed past its memory.max is OOM-killed and restarted, and the servers are left alone', async () => {
  const api = createClient({ baseUrl: origin, token: TOKEN });
  await waitFor(
    async () =>
      (await api.call(healthRoute)).status === 'ok' ? true : undefined,
    'the Gateway to answer',
  );
  const cgroup = await unitDir();
  const leaf = join(cgroup, 'gateway');
  expect(readFileSync(join(leaf, 'memory.max'), 'utf8').trim()).toBe(
    `${CEILING_BYTES}`,
  );
  const firstPid = await property('MainPID');

  // A server runs, in a sibling of the leaf: the OOM must not reach it.
  const client = new Client(
    { name: 'e2e-oom', version: '1.0.0' },
    SESSION_REVISION,
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
    }),
  );
  // The Discovery of each server runs behind `start`: its tools come after.
  await waitFor(async () => {
    const { tools } = await client.listTools();
    return tools.some((tool) => tool.name === 'echo_twice') ? true : undefined;
  }, 'the Discovery of echo');
  await client.callTool({ name: 'echo_twice', arguments: { text: 'a' } });
  const serverCgroups = readdirSync(cgroup).filter((name) =>
    name.startsWith('srv-'),
  );
  // The Discovery's instance may still be draining under a dotted name.
  expect(serverCgroups.length).toBeGreaterThan(0);

  // The leak: the Gateway reads each of these bodies whole before it answers.
  const body = Buffer.concat([
    Buffer.from('{"value":"'),
    Buffer.alloc(100 * 1024 * 1024, 'a'),
    Buffer.from('"}'),
  ]);
  const pushes = Array.from({ length: 6 }, (_, index) =>
    fetch(`${origin}/api/secrets/leak-${index}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        'content-type': 'application/json',
      },
      body,
    }).then(
      () => undefined,
      () => undefined,
    ),
  );

  // Until the manager schedules the restart, what the cgroups counted.
  let serverKills = 0;
  await waitFor(async () => {
    try {
      for (const name of readdirSync(cgroup)) {
        if (name.startsWith('srv-')) {
          serverKills += oomKills(join(cgroup, name));
        }
      }
    } catch {
      // The cgroup is gone with the unit.
    }
    return Number(await property('NRestarts')) >= 1 ? true : undefined;
  }, 'the OOM kill of the Gateway');
  await Promise.all(pushes);
  await client.close().catch(() => {});
  // The kernel OOM killer chose a process of the unit, and it was the MainPID.
  const { out: lines } = await run('journalctl', [
    '--user',
    '-u',
    unit,
    '--no-pager',
    '-o',
    'cat',
  ]);
  expect(lines).toContain('The kernel OOM killer killed some processes');
  expect(lines).toContain('Main process exited, code=killed, status=9/KILL');
  // No server's own cgroup took an OOM kill: the ceiling is the Gateway's alone.
  expect(serverKills).toBe(0);

  // systemd restarts it: a new MainPID, serving again, with its net back.
  await waitFor(async () => {
    const pid = await property('MainPID');
    return pid !== '0' && pid !== firstPid ? pid : undefined;
  }, 'systemd to restart the Gateway');
  await waitFor(
    async () =>
      (await api.call(healthRoute)).status === 'ok' ? true : undefined,
    'the restarted Gateway to answer',
  );
  expect(Number(await property('NRestarts'))).toBeGreaterThanOrEqual(1);
  expect(
    readFileSync(join(await unitDir(), 'gateway', 'memory.max'), 'utf8').trim(),
  ).toBe(`${CEILING_BYTES}`);
}, 90_000);
