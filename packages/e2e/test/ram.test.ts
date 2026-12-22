import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import {
  createClient,
  healthRoute,
  PrewarmSchema,
  StopAllSchema,
} from '@umcp/contracts';
import {
  echoMcpServers,
  type RunningBinary,
  SESSION_REVISION,
  serversWithEvent,
  startBinary,
} from '../src/harness.ts';
import { umcpBin } from '../src/umcp-bin.ts';

// Regression guard for the RAM ceiling of spec sections 9.9 and 16.3, on the
// compiled binary and the example Config: PSS at start, five MCP clients and
// the marginal cost of the MainPID, a few calls, then the clients leave,
// `stop-all`, and PSS back at rest. Either reading at rest fails the test
// above the ceiling.
//
// "At rest" means no aggregated server running. Lazy-loading gets there: a
// server only runs when it is called, and the background Discovery lets it
// sleep again. So the binary runs with a PATH that holds none of the commands
// the example names (npx, node, docker, umcp): the Discovery of every enabled
// entry is attempted, fails fast, and nothing third-party is downloaded or run
// in CI. The Config itself is fully loaded. The exception is `fs`: `umcp` is
// the binary itself, which the Gateway relaunches without the PATH (spec
// section 8.9), so its Discovery succeeds and the server goes back to sleep.
// One entry is added to the Config, `echo`, an absolute path to the fixture,
// so that the series has a server to prewarm, call and stop.
const CEILING_MIB = 100;
// A short settle time after start, so the Gateway has finished its Discoveries.
const SETTLE_MS = 30_000;

const CLIENTS = 5;
// The marginal ceiling of section 16.3 holds for the whole cgroup; the MainPID is only a part of it.
const MARGINAL_CEILING_MIB = 10;

const examplePath = join(import.meta.dir, '../../../examples/config.jsonc');
// Every entry of the example but `mongo-write`, which is disabled, and `fs`.
// Their Discovery fails: `fs` and `echo`, which the test adds, succeed.
const THIRD_PARTY_ENTRIES = ['mongo', 'heroku', 'coolify', 'grafana', 'fetch'];
const LAUNCHED_ENTRIES = ['echo', 'fs'];

const EXAMPLE_SECRETS = [
  'mongo/main',
  'mongo/staging',
  'mongo/analytics',
  'mongo/archive',
  'heroku/HEROKU_API_KEY',
  'coolify/COOLIFY_TOKEN',
  'grafana/GRAFANA_API_KEY',
  'fs/FS_API_KEY',
];

/** PSS in Mio, from the text of `/proc/<pid>/smaps_rollup` (its values are in kB). */
function pssMiB(smapsRollup: string): number {
  const match = /^Pss:\s+(\d+) kB$/m.exec(smapsRollup);
  if (match === null) {
    throw new Error(`no Pss line in smaps_rollup:\n${smapsRollup}`);
  }
  return Number(match[1]) / 1024;
}

test('the smaps_rollup parser reads Pss in kB as Mio', () => {
  const rollup = [
    'Rss:              40960 kB',
    'Pss:              10240 kB',
    'Pss_Anon:          8192 kB',
  ].join('\n');
  expect(pssMiB(rollup)).toBe(10);
});

let binary: RunningBinary;
let emptyPath: string;

/** The example Config, with the `echo` fixture as one more entry. */
async function configWithEcho(): Promise<string> {
  const text = await readFile(examplePath, 'utf8');
  const opening = '"mcpServers": {';
  if (!text.includes(opening)) throw new Error('no mcpServers in the example');
  const echo = JSON.stringify(echoMcpServers.echo);
  return text.replace(opening, `${opening}\n    "echo": ${echo},`);
}

beforeAll(async () => {
  if (!existsSync(umcpBin())) {
    throw new Error(`no binary at ${umcpBin()}: run "bun run build" first`);
  }
  emptyPath = await mkdtemp(join(tmpdir(), 'umcp-e2e-path-'));
  binary = await startBinary({
    configText: await configWithEcho(),
    path: emptyPath,
    // The example references Secrets: with them in the Vault, each entry gets
    // as far as its Discovery, which is what the test counts.
    secrets: Object.fromEntries(EXAMPLE_SECRETS.map((name) => [name, 'x'])),
  });
}, 30_000);
afterAll(async () => {
  await binary?.stop();
  if (emptyPath) await rm(emptyPath, { recursive: true, force: true });
});

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

const bearer = () => ({ authorization: `Bearer ${binary.token}` });

async function post(path: string): Promise<unknown> {
  const response = await fetch(`${binary.origin}${path}`, {
    method: 'POST',
    headers: bearer(),
  });
  if (!response.ok) {
    throw new Error(`POST ${path} answered ${response.status}`);
  }
  return response.json();
}

async function mainPidMiB(): Promise<number> {
  return pssMiB(await readFile(`/proc/${binary.pid}/smaps_rollup`, 'utf8'));
}

function expectAtRest(mib: number, when: string) {
  if (mib > CEILING_MIB) {
    throw new Error(
      `the MainPID weighs ${mib.toFixed(1)} Mio of PSS ${when}, above the ${CEILING_MIB} Mio ceiling`,
    );
  }
}

/**
 * Writes the readings into the summary of the GitHub Actions job, so that a
 * green run still shows them: this is how the ceiling is compared between
 * architectures. Does nothing outside of Actions.
 */
async function summarize(readings: Readonly<Record<string, number>>) {
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary === undefined) return;
  const rows = Object.entries(readings)
    .map(([when, mib]) => `| ${when} | ${mib.toFixed(1)} |`)
    .join('\n');
  await appendFile(
    summary,
    `### MainPID PSS, ${process.platform}-${process.arch}\n\n| when | Mio |\n| --- | --- |\n${rows}\n`,
  );
}

async function connectClient(): Promise<Client> {
  const client = new Client(
    { name: 'e2e-ram', version: '1.0.0' },
    SESSION_REVISION,
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${binary.origin}/mcp`), {
      requestInit: { headers: bearer() },
    }),
  );
  return client;
}

test('the example Config is loaded whole and leaves the Gateway at rest', async () => {
  // The Discoveries run in the background: wait for each to have ended.
  const deadline = Date.now() + 20_000;
  const ended = () =>
    serversWithEvent(binary.output(), 'discovery.failed').length +
    serversWithEvent(binary.output(), 'discovery.completed').length;
  while (
    ended() < THIRD_PARTY_ENTRIES.length + LAUNCHED_ENTRIES.length &&
    Date.now() < deadline
  ) {
    await sleep(100);
  }
  const output = binary.output();
  expect(serversWithEvent(output, 'config.entry_invalid')).toEqual([]);
  expect(output).not.toContain('"event":"config.invalid"');
  // Each enabled entry was read and its Discovery attempted, so none was
  // silently skipped.
  expect(serversWithEvent(output, 'discovery.failed').sort()).toEqual(
    [...THIRD_PARTY_ENTRIES].sort(),
  );
  expect(serversWithEvent(output, 'discovery.completed').sort()).toEqual(
    LAUNCHED_ENTRIES,
  );
  // Only `fs` and `echo` ever ran, and they sleep again: nothing runs at rest.
  expect(serversWithEvent(output, 'server.started').sort()).toEqual(
    LAUNCHED_ENTRIES,
  );
  expect(serversWithEvent(output, 'server.stopped').sort()).toEqual(
    LAUNCHED_ENTRIES,
  );
  const client = createClient({ baseUrl: binary.origin, token: binary.token });
  const health = await client.call(healthRoute);
  expect(health.servers.echo?.state).toBe('sleeping');
}, 30_000);

// The PSS comes from /proc, which macOS does not have.
test.skipIf(process.platform !== 'linux')(
  `the MainPID stays under ${CEILING_MIB} Mio of PSS from start to back at rest, through five clients`,
  async () => {
    await sleep(SETTLE_MS);
    const atStart = await mainPidMiB();
    expectAtRest(atStart, 'at start with the example Config');

    const prewarmed = PrewarmSchema.parse(await post('/api/prewarm'));
    expect(prewarmed.servers.echo).toBe('running');

    const clients: Client[] = [];
    clients.push(await connectClient());
    await sleep(1_000);
    const withOne = await mainPidMiB();
    for (let n = 1; n < CLIENTS; n++) clients.push(await connectClient());
    await sleep(1_000);
    const withFive = await mainPidMiB();
    const marginal = (withFive - withOne) / (CLIENTS - 1);
    if (marginal > MARGINAL_CEILING_MIB) {
      throw new Error(
        `each client costs the MainPID ${marginal.toFixed(2)} Mio of PSS (${withOne.toFixed(1)} with 1, ${withFive.toFixed(1)} with ${CLIENTS}), above the ${MARGINAL_CEILING_MIB} Mio ceiling`,
      );
    }

    for (const [n, client] of clients.entries()) {
      const result = await client.callTool({
        name: 'echo_twice',
        arguments: { text: `c${n}` },
      });
      expect(result.content).toEqual([{ type: 'text', text: `c${n}c${n}` }]);
    }

    await Promise.all(clients.map((client) => client.close()));
    const stopped = StopAllSchema.parse(await post('/api/stop-all'));
    expect([...stopped.stopped].sort()).toEqual(LAUNCHED_ENTRIES);
    const health = await createClient({
      baseUrl: binary.origin,
      token: binary.token,
    }).call(healthRoute);
    expect(health.servers.echo?.state).toBe('sleeping');

    await sleep(SETTLE_MS);
    const backAtRest = await mainPidMiB();
    await summarize({ atStart, withOne, withFive, backAtRest });
    expectAtRest(backAtRest, 'back at rest after the series and stop-all');
  },
  2 * SETTLE_MS + 60_000,
);
