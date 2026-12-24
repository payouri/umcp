import { afterAll, beforeAll, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { createClient, healthRoute, stateRoute } from '@umcp/contracts';
import { SESSION_REVISION, TOKEN } from './harness.ts';
import { seedVault } from './vault-seed.ts';

// The Gateway in the container of compose.yaml: the image is built from the
// sources through compose.build.yaml, the key comes from the mounted secret, and the port is reached on
// the loopback of the host. Skipped where no docker daemon answers.
const root = resolve(import.meta.dir, '../../..');
const available =
  spawnSync('docker', ['compose', 'version'], { stdio: 'ignore' }).status ===
    0 && spawnSync('docker', ['info'], { stdio: 'ignore' }).status === 0;

const project = `umcp-e2e-${process.pid}`;
const API_KEY = 'e2e-fs-key';
const VERSION = process.env.UMCP_BUILD_VERSION ?? '1.2.3';

let dir: string;
let origin: string;
let fsApi: Server;
let seenApiKey: string | undefined;
let env: Record<string, string>;

const compose = (...args: string[]) =>
  spawnSync(
    'docker',
    [
      'compose',
      '-f',
      'compose.yaml',
      '-f',
      'compose.build.yaml',
      '-p',
      project,
      ...args,
    ],
    { cwd: root, env, encoding: 'utf8' },
  );

async function waitForGateway(deadline: number) {
  for (;;) {
    try {
      const response = await fetch(`${origin}/health`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      if (response.ok) return;
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) {
      throw new Error(
        `the container did not answer:\n${compose('logs').stdout}`,
      );
    }
    await new Promise((done) => setTimeout(done, 250));
  }
}

beforeAll(async () => {
  if (!available) return;
  fsApi = createServer((request, response) => {
    seenApiKey = request.headers['x-api-key'] as string | undefined;
    response.setHeader('content-type', 'application/json');
    response.end(
      JSON.stringify({
        files: [{ name: 'note.txt', isDirectory: false }],
        total: 1,
        page: 1,
      }),
    );
  });
  await new Promise<void>((done) => fsApi.listen(0, '0.0.0.0', done));
  const apiPort = (fsApi.address() as AddressInfo).port;

  dir = await mkdtemp(join(tmpdir(), 'umcp-e2e-docker-'));
  const home = join(dir, 'universal-mcp');
  await mkdir(home, { recursive: true });
  await writeFile(
    join(home, 'config.jsonc'),
    JSON.stringify({
      mcpServers: {
        fs: {
          command: 'umcp',
          args: ['modules', 'fs'],
          env: {
            FS_BASE_URL: `http://host.docker.internal:${apiPort}`,
            FS_API_KEY: API_KEY,
          },
        },
        box: { command: 'docker', args: ['run', '-i', '--rm', 'some/image'] },
      },
    }),
  );
  await seedVault(dir, {}, { e2e: TOKEN });

  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done));
  const port = (probe.address() as AddressInfo).port;
  await new Promise((done) => probe.close(done));
  origin = `http://127.0.0.1:${port}`;

  env = {
    ...(process.env as Record<string, string>),
    UMCP_IMAGE: 'umcp:e2e',
    UMCP_BUILD_VERSION: VERSION,
    UMCP_PORT: `${port}`,
    UMCP_CONFIG_DIR: dir,
    UMCP_DATA_DIR: dir,
    UMCP_STATE_DIR: dir,
    UMCP_MASTER_KEY_FILE: join(home, 'master.key'),
    UMCP_UID: `${process.getuid?.() ?? 1000}`,
    UMCP_GID: `${process.getgid?.() ?? 1000}`,
  };
  const built = compose('build');
  if (built.status !== 0) throw new Error(`compose build:\n${built.stderr}`);
  const up = compose('up', '-d');
  if (up.status !== 0) throw new Error(`compose up:\n${up.stderr}`);
  await waitForGateway(Date.now() + 60_000);
}, 900_000);

afterAll(async () => {
  if (!available) return;
  compose('down', '--volumes', '--timeout', '5');
  await new Promise((done) => fsApi?.close(done));
  await rm(dir, { recursive: true, force: true });
}, 60_000);

test.skipIf(!available)(
  'a tool answers through the container, with the key read from the mounted secret',
  async () => {
    const client = new Client(
      { name: 'e2e', version: '1.0.0' },
      SESSION_REVISION,
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
      }),
    );
    try {
      // /health answers before the fs entry has published its tools.
      const deadline = Date.now() + 30_000;
      for (;;) {
        const { tools } = await client.listTools();
        if (tools.some((tool) => tool.name === 'fs_list_directory')) break;
        if (Date.now() > deadline) {
          throw new Error(
            `fs_list_directory never listed:\n${compose('logs').stdout}`,
          );
        }
        await new Promise((done) => setTimeout(done, 250));
      }
      const result = await client.callTool({
        name: 'fs_list_directory',
        arguments: { path: '/' },
      });
      expect(result.isError).not.toBe(true);
      expect(JSON.stringify(result.content)).toContain('note.txt');
      expect(seenApiKey).toBe(API_KEY);
    } finally {
      await client.close();
    }
  },
  60_000,
);

test.skipIf(!available)(
  '/health gives the version the image was built with',
  async () => {
    const api = createClient({ baseUrl: origin, token: TOKEN });
    expect((await api.call(healthRoute)).version).toBe(VERSION);
  },
  10_000,
);

test.skipIf(!available)(
  'the image carries the licenses of what umcp embeds',
  () => {
    const read = (file: string) =>
      compose(
        'run',
        '--rm',
        '--no-deps',
        '--entrypoint',
        'cat',
        'umcp',
        `/usr/share/doc/umcp/${file}`,
      );
    const packages = read('THIRD_PARTY_LICENSES.txt');
    expect(packages.status).toBe(0);
    expect(packages.stdout).toContain('SIL OPEN FONT LICENSE');
    const bun = read('LICENSE-bun.md');
    expect(bun.status).toBe(0);
    expect(bun.stdout).toContain('JavaScriptCore');
  },
  60_000,
);

test.skipIf(!available)(
  'without the docker socket mounted, a docker entry fails with a Problem that says what to mount',
  async () => {
    const api = createClient({ baseUrl: origin, token: TOKEN });
    const deadline = Date.now() + 30_000;
    for (;;) {
      const state = await api.call(stateRoute);
      const problem = state.problems.find(
        (item) => item.carrier.kind === 'entry' && item.carrier.name === 'box',
      );
      if (problem !== undefined) {
        expect(problem.message).toContain('/var/run/docker.sock');
        return;
      }
      if (Date.now() > deadline) throw new Error('no Problem for the entry');
      await new Promise((done) => setTimeout(done, 250));
    }
  },
  60_000,
);

test.skipIf(!available)(
  'the Host guard still refuses a Host that is not the loopback',
  async () => {
    const response = await fetch(origin, {
      headers: { host: 'evil.example' },
    });
    expect(response.status).toBe(403);
  },
  10_000,
);
