import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Client,
  type ClientOptions,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import {
  createFakePlatform,
  type FakePlatform,
  type FakePlatformOptions,
  type FakeProgram,
  type RunOptions,
} from '@umcp/platform';
import { createGateway, type Gateway, seedToken } from '../../src/index.ts';
import { createEchoServer } from '../fixtures/echo-server.ts';

export const PORT = 7337;
export const TOKEN = 'test-token';
export const TOKEN_NAME = 'test';
export const URL_MCP = `http://127.0.0.1:${PORT}/mcp`;

export interface HarnessOptions {
  /** The XDG directory of a previous harness: Snapshots survive a restart. */
  dir?: string;
  /** Whether to wait for the background Discoveries (the default). */
  settle?: boolean;
  settings?: Record<string, unknown>;
  /** Other top-level keys of the Config: `profiles`, `defaultProfile`. */
  config?: Record<string, unknown>;
  /** The mode and the memory the fake platform reports. */
  platform?: FakePlatformOptions;
  /** The whole Config file, as text, in place of `mcpServers` and `config`. */
  configText?: string;
  logPayloads?: boolean;
}

export interface Harness {
  /** The temporary directory that holds the Config and the state. */
  dir: string;
  gateway: Gateway;
  platform: FakePlatform;
  /** Parsed JSON lines the Gateway wrote on stdout. */
  logs: Array<Record<string, unknown>>;
  rawLines: string[];
  /** A real MCP client, connected through the Gateway without any socket. */
  connect(
    options?: ClientOptions,
    path?: string,
    token?: string,
  ): Promise<Client>;
  close(): Promise<void>;
}

export { seedToken };

/** The fake process: the echo fixture served over the fake pipes. */
export const echoProgram: FakeProgram = ({ stdin, stdout, exit }) =>
  createEchoServer(() => exit(3)).connect(
    new StdioServerTransport(stdin, stdout),
  );

/**
 * What a real `npm install --prefix` leaves whatever the package, and what the
 * Gateway checks before marking the folder installed: the two package.json.
 */
async function npmTree(run: RunOptions): Promise<void> {
  const prefix = run.args[run.args.indexOf('--prefix') + 1] as string;
  const spec = run.args.at(-1) as string;
  const name = spec.slice(0, spec.lastIndexOf('@'));
  await mkdir(join(prefix, 'node_modules', name), { recursive: true });
  await writeFile(join(prefix, 'package.json'), '{}');
  await writeFile(join(prefix, 'node_modules', name, 'package.json'), '{}');
}

export async function startHarness(
  mcpServers: Record<string, unknown>,
  programs: Record<string, FakeProgram> = { 'echo-server': echoProgram },
  options: HarnessOptions = {},
): Promise<Harness> {
  const dir = options.dir ?? (await mkdtemp(join(tmpdir(), 'umcp-it-')));
  await mkdir(join(dir, 'universal-mcp'), { recursive: true });
  await writeFile(
    join(dir, 'universal-mcp', 'config.jsonc'),
    options.configText ??
      JSON.stringify({
        mcpServers,
        settings: options.settings,
        ...options.config,
      }),
  );

  // The tree first: a test's own `run` writes over it.
  const custom = options.platform?.run;
  const platform = createFakePlatform(programs, {
    ...options.platform,
    async run(run) {
      if (run.args[0] === 'install' && run.args.includes('--prefix')) {
        await npmTree(run);
      }
      return (await custom?.(run)) ?? { code: 0, output: '' };
    },
  });
  const rawLines: string[] = [];
  const env = {
    XDG_CONFIG_HOME: dir,
    XDG_STATE_HOME: dir,
    XDG_DATA_HOME: dir,
    PATH: '/bin',
  };
  await seedToken(platform, env, TOKEN_NAME, TOKEN);
  const gateway = createGateway({
    platform,
    port: PORT,
    env,
    write: (line) => rawLines.push(line),
    logPayloads: options.logPayloads,
  });
  await gateway.start();
  if (options.settle !== false) await gateway.settled();

  const clients: Client[] = [];
  return {
    dir,
    gateway,
    platform,
    rawLines,
    get logs() {
      return rawLines.map(
        (line) => JSON.parse(line.slice(3)) as Record<string, unknown>,
      );
    },
    async connect(options, path = '/mcp', token = TOKEN) {
      const client = new Client(
        { name: 'test-session', version: '1.0.0' },
        options,
      );
      await client.connect(
        new StreamableHTTPClientTransport(new URL(path, URL_MCP), {
          fetch: (input, init) => gateway.fetch(new Request(input, init)),
          requestInit: { headers: { Authorization: `Bearer ${token}` } },
        }),
      );
      clients.push(client);
      return client;
    },
    async close() {
      await Promise.all(clients.map((client) => client.close()));
      await gateway.stop();
      // A directory handed in belongs to the test that made it.
      if (options.dir === undefined) {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}
