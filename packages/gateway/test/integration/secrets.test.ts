import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import {
  type Health,
  healthRoute,
  type ImportPlaintext,
  importPlaintextRoute,
  listSecretsRoute,
  type SecretInfo,
} from '@umcp/contracts';
import { createFakePlatform, type FakeProgram } from '@umcp/platform';
import type { ServerSpec } from '../../src/config/parse.ts';
import { createLogger } from '../../src/log/logger.ts';
import { createMasker } from '../../src/log/masker.ts';
import {
  createAggregatedServer,
  MAX_CONSECUTIVE_CRASHES,
} from '../../src/servers/aggregated-server.ts';
import type { SnapshotStore } from '../../src/servers/snapshot-store.ts';
import { createEchoServer } from '../fixtures/echo-server.ts';
import { echoProgram, PORT, startHarness, TOKEN } from './helpers.ts';

const MINUTE = 60_000;

const spec = (env: ServerSpec['env']): ServerSpec => ({
  name: 'echo',
  command: 'echo-server',
  args: [],
  env,
  startupTimeoutMs: MINUTE,
  callTimeoutMs: 5 * MINUTE,
  idleTimeoutMs: 'never',
});

const emptyStore: SnapshotStore = {
  read: () => Promise.resolve(undefined),
  write: () => Promise.resolve(),
  remove: () => Promise.resolve(),
};

/** A server over a Vault that the test edits through `values`. */
async function lazy(
  env: ServerSpec['env'],
  values: Record<string, string>,
  programs: Record<string, FakeProgram> = { 'echo-server': echoProgram },
) {
  const platform = createFakePlatform(programs);
  const masker = createMasker();
  masker.learn(
    Object.entries(values).map(([name, value]) => ({ name, value })),
  );
  const server = await createAggregatedServer({
    spec: spec(env),
    secrets: (name) => values[name],
    platform,
    log: createLogger({ write: () => {} }),
    masker,
    env: {},
    store: emptyStore,
    onChange: () => {},
  });
  return { server, platform };
}

const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error as Error & { errorCode?: string },
  );

describe('a server that references Secrets', () => {
  test('a Secret that is absent keeps it from launching, and the call names the Secret', async () => {
    const { server, platform } = await lazy({ KEY: `\${secret:echo/KEY}` }, {});
    expect(server.state).toBe('config_missing');
    expect(server.missing).toEqual(['echo/KEY']);

    await server.discover();
    const error = await failureOf(server.call('echo', { text: 'x' }));
    expect(error?.errorCode).toBe('config_missing');
    expect(error?.message).toContain('echo/KEY');
    expect(platform.spawned).toHaveLength(0);
    // Not a Discovery failure: the Secret is what is missing.
    expect(server.discoveryError).toBeUndefined();
  });

  test('an empty Secret counts as missing', async () => {
    const { server, platform } = await lazy(
      { KEY: `\${secret:echo/KEY}` },
      { 'echo/KEY': '' },
    );
    expect(server.state).toBe('config_missing');
    await failureOf(server.call('echo', { text: 'x' }));
    expect(platform.spawned).toHaveLength(0);
  });

  test('references are resolved at launch, and an object is sent as JSON', async () => {
    const { server, platform } = await lazy(
      {
        KEY: `\${secret:echo/KEY}`,
        PLAIN: 'as-is',
        MDB: { dev: `\${secret:mongo/dev}`, local: 'mongodb://localhost' },
      },
      { 'echo/KEY': 'k-value', 'mongo/dev': 'mongodb://u:p@dev' },
    );
    expect(server.state).toBe('sleeping');
    await server.call('echo', { text: 'x' });
    expect(platform.spawned[0]?.env).toMatchObject({
      KEY: 'k-value',
      PLAIN: 'as-is',
      MDB: '{"dev":"mongodb://u:p@dev","local":"mongodb://localhost"}',
    });
    await server.stop();
  });

  test('a Secret deleted while the server runs puts it in config_missing once it restarts', async () => {
    const values: Record<string, string> = { 'echo/KEY': 'v1' };
    const { server, platform } = await lazy(
      { KEY: `\${secret:echo/KEY}` },
      values,
    );
    await server.call('echo', { text: 'x' });
    expect(server.state).toBe('running');

    delete values['echo/KEY'];
    await server.restart();
    expect(server.state).toBe('config_missing');
    expect(platform.running).toBe(0);
    expect(
      (await failureOf(server.call('echo', { text: 'x' })))?.errorCode,
    ).toBe('config_missing');
  });

  test('replacing a Secret restarts the instance, which launches again with the new value, with no Discovery of its own', async () => {
    const values: Record<string, string> = { 'echo/KEY': 'v1' };
    const { server, platform } = await lazy(
      { KEY: `\${secret:echo/KEY}` },
      values,
    );
    await server.call('echo', { text: 'x' });
    values['echo/KEY'] = 'v2';
    await server.restart();
    expect(platform.running).toBe(0);
    await server.call('echo', { text: 'y' });
    expect(platform.spawned.map((s) => s.env.KEY)).toEqual(['v1', 'v2']);
    await server.stop();
  });

  test('a Secret replaced while the server starts reaches the instance that takes the calls', async () => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    const slow: FakeProgram = async (io) => {
      await gate;
      await echoProgram(io);
    };
    const values: Record<string, string> = { 'echo/KEY': 'v1' };
    const { server, platform } = await lazy(
      { KEY: `\${secret:echo/KEY}` },
      values,
      { 'echo-server': slow },
    );
    const call = server.call('echo', { text: 'x' });
    await platform.advance(0);
    expect(server.state).toBe('starting');

    values['echo/KEY'] = 'v2';
    await server.restart();
    open();
    await call;
    expect(platform.spawned.map((s) => s.env.KEY)).toEqual(['v1', 'v2']);
    expect(platform.running).toBe(1);
    await server.call('echo', { text: 'y' });
    expect(platform.spawned).toHaveLength(2);
    await server.stop();
  });

  test('a start that fails with the Secret a restart replaced counts no crash, and starts again', async () => {
    let open = () => {};
    const gate = new Promise<void>((resolve) => (open = resolve));
    const picky: FakeProgram = async (io) => {
      await gate;
      if (io.env.KEY === 'v1') io.exit(1);
      else await echoProgram(io);
    };
    const values: Record<string, string> = { 'echo/KEY': 'v1' };
    const { server, platform } = await lazy(
      { KEY: `\${secret:echo/KEY}` },
      values,
      { 'echo-server': picky },
    );
    const call = server.call('echo', { text: 'x' });
    await platform.advance(0);
    values['echo/KEY'] = 'v2';
    await server.restart();
    open();
    expect((await call).content).toEqual([{ type: 'text', text: 'x' }]);
    expect(platform.spawned.map((s) => s.env.KEY)).toEqual(['v1', 'v2']);
    expect(server.crashes).toBe(0);
    await server.stop();
  });

  test('a Secret that comes back takes a server out of config_missing and out of failure', async () => {
    const values: Record<string, string> = {};
    const { server } = await lazy({ KEY: `\${secret:echo/KEY}` }, values);
    expect(server.state).toBe('config_missing');
    values['echo/KEY'] = 'back';
    await server.restart();
    expect(server.state).toBe('sleeping');
  });

  test('a Secret value never shows in the stderr tail of a crash', async () => {
    const exiting: FakeProgram = ({ stdin, stdout, stderr, exit }) => {
      stderr.write('connecting with mongodb://u:pa55@dev and pa55\n');
      return createEchoServer(() => exit(1)).connect(
        new StdioServerTransport(stdin, stdout),
      );
    };
    const { server, platform } = await lazy(
      { MDB: { dev: `\${secret:mongo/dev}` } },
      { 'mongo/dev': 'pa55' },
      { 'echo-server': exiting },
    );
    await failureOf(server.call('crash', {}));
    await platform.advance(0);
    const tail = server.lastCrash?.stderrTail.join('\n') ?? '';
    expect(tail).toContain('connecting with');
    expect(tail).not.toContain('pa55');
    expect(tail).toContain('«secret:mongo/dev»');
  });

  test('a server in failure leaves it when a replaced Secret restarts it', async () => {
    const crashing: FakeProgram = ({ stdin, stdout, exit }) =>
      createEchoServer(() => exit(1)).connect(
        new StdioServerTransport(stdin, stdout),
      );
    const values: Record<string, string> = { 'echo/KEY': 'v1' };
    const { server, platform } = await lazy(
      { KEY: `\${secret:echo/KEY}` },
      values,
      { 'echo-server': crashing },
    );
    for (let i = 0; i < MAX_CONSECUTIVE_CRASHES; i++) {
      const call = failureOf(server.call('crash', {}));
      await platform.advance(30_000);
      await call;
    }
    expect(server.state).toBe('failed');
    values['echo/KEY'] = 'v2';
    await server.restart();
    expect(server.state).toBe('sleeping');
  });
});

let harness: Awaited<ReturnType<typeof startHarness>> | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await harness?.close();
  harness = undefined;
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

const request = (method: string, path: string, body?: unknown, token = TOKEN) =>
  (harness as NonNullable<typeof harness>).gateway.fetch(
    new Request(`http://127.0.0.1:${PORT}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );

const health = async () =>
  (await (await request('GET', '/health')).json()) as Health;
const secretsList = async (): Promise<SecretInfo[]> =>
  listSecretsRoute.responses[200].content['application/json'].schema.parse(
    await (await request('GET', '/api/secrets')).json(),
  ).secrets;
const encoded = (name: string) => encodeURIComponent(name);

const withKey = {
  echo: {
    command: 'echo-server',
    env: { API_KEY: `\${secret:echo/API_KEY}` },
  },
};

describe('/api/secrets', () => {
  test('is behind the bearer', async () => {
    harness = await startHarness({});
    expect(
      (await request('GET', '/api/secrets', undefined, 'nope')).status,
    ).toBe(401);
  });

  test('writes a value, lists it without that value, with its entries and state', async () => {
    harness = await startHarness(withKey);
    expect(await secretsList()).toEqual([]);

    const put = await request(
      'PUT',
      `/api/secrets/${encoded('echo/API_KEY')}`,
      {
        value: 'sk-live-very-secret',
      },
    );
    expect(put.status).toBe(200);
    expect(JSON.stringify(await put.json())).not.toContain(
      'sk-live-very-secret',
    );

    await request('PUT', `/api/secrets/${encoded('lonely')}`, { value: 'x' });
    await request('PUT', `/api/secrets/${encoded('blank')}`, { value: '' });

    const response = await request('GET', '/api/secrets');
    expect(await response.clone().text()).not.toContain('sk-live-very-secret');
    const list = await secretsList();
    const byName = Object.fromEntries(list.map((s) => [s.name, s]));
    expect(byName['echo/API_KEY']).toMatchObject({
      entries: ['echo'],
      state: 'ok',
    });
    expect(byName.lonely).toMatchObject({ entries: [], state: 'orphan' });
    expect(byName.blank).toMatchObject({ entries: [], state: 'empty' });
    expect(Date.parse(byName.lonely?.created_at ?? '')).not.toBeNaN();
    expect(Date.parse(byName.lonely?.updated_at ?? '')).not.toBeNaN();
  });

  test('the Vault file is 0600, names in clear, values encrypted', async () => {
    harness = await startHarness(withKey);
    await request('PUT', `/api/secrets/${encoded('echo/API_KEY')}`, {
      value: 'sk-live-very-secret',
    });
    const path = join(harness.dir, 'universal-mcp', 'secrets.json');
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    const text = await readFile(path, 'utf8');
    expect(text).toContain('echo/API_KEY');
    expect(text).not.toContain('sk-live-very-secret');
  });

  test('refuses a name outside the rule, and a body without a value, with a 422', async () => {
    harness = await startHarness({});
    const badName = await request('PUT', `/api/secrets/${encoded('no good')}`, {
      value: 'x',
    });
    expect(badName.status).toBe(422);
    const noValue = await request('PUT', '/api/secrets/fine', {});
    expect(noValue.status).toBe(422);
    expect(await secretsList()).toEqual([]);
  });

  test('deletes a Secret, and answers 404 for one that is not there', async () => {
    harness = await startHarness({});
    await request('PUT', '/api/secrets/a', { value: 'x' });
    expect((await request('DELETE', '/api/secrets/a')).status).toBe(204);
    expect((await request('DELETE', '/api/secrets/a')).status).toBe(404);
    expect(await secretsList()).toEqual([]);
  });
});

describe('an entry that references a Secret, through the Gateway', () => {
  test('a disabled entry still counts as using its Secret', async () => {
    harness = await startHarness({}, undefined, {
      configText: JSON.stringify({
        mcpServers: {
          echo: { ...withKey.echo, disabled: true },
          broken: {
            command: 'echo-server',
            env: { API_KEY: `\${secret:broken/API_KEY}` },
            startupTimeout: 'soon',
          },
        },
      }),
    });
    const { servers } = await health();
    expect([servers.echo?.state, servers.broken?.state]).toEqual([
      'disabled',
      'invalid',
    ]);
    await request('PUT', `/api/secrets/${encoded('echo/API_KEY')}`, {
      value: 'v1',
    });
    await request('PUT', `/api/secrets/${encoded('broken/API_KEY')}`, {
      value: 'v2',
    });
    expect(
      (await secretsList()).map((s) => [s.name, s.entries, s.state]),
    ).toEqual([
      ['echo/API_KEY', ['echo'], 'ok'],
      ['broken/API_KEY', ['broken'], 'ok'],
    ]);
  });

  test('is config_missing before any launch, and /health says which Secret', async () => {
    harness = await startHarness(withKey);
    const body = await health();
    expect(body.status).toBe('degraded');
    expect(body.servers.echo).toMatchObject({
      state: 'config_missing',
      missing: ['echo/API_KEY'],
    });
    expect(harness.platform.spawned).toHaveLength(0);
    const problem = harness.gateway
      .problems()
      .find((p) => p.code === 'config_missing');
    expect(problem?.carrier).toEqual({ kind: 'entry', name: 'echo' });
    expect(problem?.message).toContain('echo/API_KEY');
  });

  test('leaves config_missing when the Secret is written, with no Discovery', async () => {
    harness = await startHarness(withKey);
    await request('PUT', `/api/secrets/${encoded('echo/API_KEY')}`, {
      value: 'v1',
    });
    const body = await health();
    expect(body.servers.echo?.state).toBe('sleeping');
    expect(body.status).toBe('ok');
    expect(harness.platform.spawned).toHaveLength(0);
  });

  test('goes back to config_missing when its Secret is deleted', async () => {
    harness = await startHarness(withKey);
    await request('PUT', '/api/secrets/echo%2FAPI_KEY', { value: 'v1' });
    await request('DELETE', '/api/secrets/echo%2FAPI_KEY');
    expect((await health()).servers.echo).toMatchObject({
      state: 'config_missing',
      missing: ['echo/API_KEY'],
    });
  });

  test('launches with the value after a restart of the Gateway, and a replaced Secret relaunches it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'umcp-secrets-'));
    dirs.push(dir);
    harness = await startHarness(withKey, undefined, { dir });
    await request('PUT', '/api/secrets/echo%2FAPI_KEY', { value: 'v1' });
    await harness.close();

    harness = await startHarness(withKey, undefined, { dir });
    // Discovered at start, with the Secret resolved from the Vault on disk.
    expect(harness.platform.spawned[0]?.env.API_KEY).toBe('v1');

    const client = await harness.connect();
    await client.callTool({ name: 'echo_echo', arguments: { text: 'x' } });
    const launches = harness.platform.spawned.length;
    expect(harness.platform.running).toBe(1);

    await request('PUT', '/api/secrets/echo%2FAPI_KEY', { value: 'v2' });
    expect(harness.platform.running).toBe(0);
    await client.callTool({ name: 'echo_echo', arguments: { text: 'y' } });
    expect(harness.platform.spawned).toHaveLength(launches + 1);
    expect(harness.platform.spawned.at(-1)?.env.API_KEY).toBe('v2');
  });

  test('no value shows in /health, the log or the Problems', async () => {
    harness = await startHarness(withKey);
    await request('PUT', '/api/secrets/echo%2FAPI_KEY', {
      value: 'sk-live-very-secret',
    });
    const seen = [
      JSON.stringify(await health()),
      JSON.stringify(harness.gateway.problems()),
      harness.rawLines.join(''),
    ].join('\n');
    expect(seen).not.toContain('sk-live-very-secret');
  });
});

describe('plaintext values', () => {
  const text = `{
  // the servers
  "mcpServers": {
    "echo": {
      "command": "echo-server",
      "env": {
        "HEROKU_API_KEY": "hrku-plain-value", // pasted
        "LANG": "fr",
        "MDB_MCP_CONNECTION_STRINGS": { "dev": "mongodb://u:p@dev" }
      }
    }
  }
}
`;

  test('raise one Problem per entry, never showing the value', async () => {
    harness = await startHarness({}, undefined, { configText: text });
    const problems = harness.gateway
      .problems()
      .filter((p) => p.code === 'secret_plaintext');
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      severity: 'warning',
      carrier: { kind: 'entry', name: 'echo' },
    });
    expect(JSON.stringify(problems)).not.toContain('hrku-plain-value');
    expect(JSON.stringify(problems)).not.toContain('mongodb://');
  });

  test('import-plaintext moves them into the Vault, keeps the rest of the file, and clears the Problem', async () => {
    harness = await startHarness({}, undefined, { configText: text });
    const response = await request('POST', '/api/secrets/import-plaintext');
    expect(response.status).toBe(200);
    const body: ImportPlaintext = importPlaintextRoute.responses[200].content[
      'application/json'
    ].schema.parse(await response.json());
    expect(body.imported).toEqual([
      {
        entry: 'echo',
        variable: 'HEROKU_API_KEY',
        secret: 'echo/HEROKU_API_KEY',
      },
      {
        entry: 'echo',
        variable: 'MDB_MCP_CONNECTION_STRINGS',
        key: 'dev',
        secret: 'echo/MDB_MCP_CONNECTION_STRINGS/dev',
      },
    ]);

    const file = await readFile(
      join(harness.dir, 'universal-mcp', 'config.jsonc'),
      'utf8',
    );
    expect(file).not.toContain('hrku-plain-value');
    expect(file).not.toContain('mongodb://');
    expect(file).toContain(
      `"HEROKU_API_KEY": "\${secret:echo/HEROKU_API_KEY}"`,
    );
    expect(file).toContain('// the servers');
    expect(file).toContain('"LANG": "fr"');

    expect(
      harness.gateway.problems().filter((p) => p.code === 'secret_plaintext'),
    ).toEqual([]);
    expect((await secretsList()).map((s) => [s.name, s.state])).toEqual([
      ['echo/HEROKU_API_KEY', 'ok'],
      ['echo/MDB_MCP_CONNECTION_STRINGS/dev', 'ok'],
    ]);
    expect((await health()).servers.echo?.state).not.toBe('config_missing');
  });

  test('the entry then launches with the very same values, from the Vault', async () => {
    harness = await startHarness({}, undefined, { configText: text });
    const spawnedBefore = harness.platform.spawned.length;
    await request('POST', '/api/secrets/import-plaintext');
    const client = await harness.connect();
    await client.callTool({ name: 'echo_echo', arguments: { text: 'x' } });
    const env = harness.platform.spawned[spawnedBefore]?.env;
    expect(env?.HEROKU_API_KEY).toBe('hrku-plain-value');
    expect(env?.MDB_MCP_CONNECTION_STRINGS).toBe('{"dev":"mongodb://u:p@dev"}');
    expect(env?.LANG).toBe('fr');
  });

  test('import-plaintext puts in service a change of the file the watcher has not reloaded yet', async () => {
    harness = await startHarness({}, undefined, { configText: text });
    const h = harness;
    const timers = h.platform.pendingTimers;
    await writeFile(
      join(h.dir, 'universal-mcp', 'config.jsonc'),
      text.replace(
        '"mcpServers": {',
        '"mcpServers": {\n    "added": { "command": "echo-server" },',
      ),
    );
    for (let i = 0; i < 500 && h.platform.pendingTimers <= timers; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    // Within the 200 ms of grouping: the watcher has not reloaded the file yet.
    expect(
      (await request('POST', '/api/secrets/import-plaintext')).status,
    ).toBe(200);
    await h.platform.advance(200);
    await h.gateway.settled();

    expect((await health()).servers.added).toBeDefined();
  });

  test('import-plaintext with nothing to move changes nothing', async () => {
    harness = await startHarness(withKey);
    const response = await request('POST', '/api/secrets/import-plaintext');
    expect(await response.json()).toEqual({ imported: [] });
  });

  test('an entry written while import-plaintext runs stays in the file', async () => {
    harness = await startHarness({}, undefined, { configText: text });
    const [imported, added] = await Promise.all([
      request('POST', '/api/secrets/import-plaintext'),
      request('POST', '/api/servers', {
        name: 'fresh',
        entry: { command: 'echo-server' },
      }),
    ]);
    expect(imported.status).toBe(200);
    expect(added.status).toBe(201);
    const file = await readFile(
      join(harness.dir, 'universal-mcp', 'config.jsonc'),
      'utf8',
    );
    expect(file).toContain('"fresh"');
    expect(file).not.toContain('hrku-plain-value');
  });

  test('a name already held by another value is not overwritten', async () => {
    harness = await startHarness({}, undefined, { configText: text });
    await request('PUT', '/api/secrets/echo%2FHEROKU_API_KEY', {
      value: 'someone-elses',
    });
    const response = await request('POST', '/api/secrets/import-plaintext');
    const body = (await response.json()) as ImportPlaintext;
    expect(body.imported[0]?.secret).toBe('echo/HEROKU_API_KEY-2');
    const names = new Map(
      (await secretsList()).map((secret) => [secret.name, secret]),
    );
    expect(names.get('echo/HEROKU_API_KEY')?.entries).toEqual([]);
  });
});

test('health keeps its contract with a config_missing server', async () => {
  harness = await startHarness(withKey);
  const schema = healthRoute.responses[200].content['application/json'].schema;
  expect(
    schema.parse(await (await request('GET', '/health')).json()),
  ).toBeDefined();
});
