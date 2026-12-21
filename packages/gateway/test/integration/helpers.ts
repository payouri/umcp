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
import { RELOAD_DEBOUNCE_MS } from '../../src/config/watch.ts';
import { createGateway, type Gateway, seedToken } from '../../src/index.ts';
import { unreachableImages } from '../fake-images.ts';
import { createEchoServer } from '../fixtures/echo-server.ts';

export const PORT = 7337;
export const TOKEN = 'test-token';
export const TOKEN_NAME = 'test';
export const URL_MCP = `http://127.0.0.1:${PORT}/mcp`;

/**
 * The only revision the Gateway serves to Sessions. A pin, not `auto`: a
 * quiet fallback to `initialize` would hide a gap.
 */
export const SESSION_REVISION = {
  versionNegotiation: { mode: { pin: '2026-07-28' } },
} satisfies ClientOptions;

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
  /** The scrypt cost of a backup export. Without it, age's own. */
  scryptWorkFactor?: number;
}

export interface Harness {
  /** The temporary directory that holds the Config and the state. */
  dir: string;
  gateway: Gateway;
  platform: FakePlatform;
  /** Parsed JSON lines the Gateway wrote on stdout. */
  logs: Array<Record<string, unknown>>;
  rawLines: string[];
  /**
   * A real MCP client, connected through the Gateway without any socket,
   * always pinned to `2026-07-28`: `options` cannot replace the pin.
   */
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
    images: unreachableImages,
    port: PORT,
    env,
    write: (line) => rawLines.push(line),
    logPayloads: options.logPayloads,
    scryptWorkFactor: options.scryptWorkFactor,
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
        { ...options, ...SESSION_REVISION },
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

/** Where the Gateway stood on its Config before a write: see `untilReloaded`. */
export interface ConfigMark {
  /** The `config` object of `/health`, which moves at each read of the file. */
  status: string;
  timers: number;
}

async function configStatus(h: Harness): Promise<string> {
  const response = await h.gateway.fetch(
    new Request(`http://127.0.0.1:${PORT}/health`, {
      headers: { authorization: `Bearer ${TOKEN}` },
    }),
  );
  const body = (await response.json()) as { config: unknown };
  return JSON.stringify(body.config);
}

/** Taken before a write of the Config, by a test or through the API. */
export async function markConfig(h: Harness): Promise<ConfigMark> {
  return { status: await configStatus(h), timers: h.platform.pendingTimers };
}

/**
 * Plays the 200 ms of grouping on the fake clock until the Gateway has read
 * the Config again: `loaded_at` moves for a valid file, `state` for a broken one.
 *
 * A new pending timer is not enough on its own. A write makes two fs events,
 * and under load the second can arrive after the reload: its debounce stays
 * pending, the next write only replaces it, and the count never grows. After
 * 200 ms without a new timer, the clock moves anyway.
 */
export async function untilReloaded(h: Harness, mark: ConfigMark) {
  for (let i = 0; i < 500; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    if (h.platform.pendingTimers <= mark.timers && i < 20) continue;
    await h.platform.advance(RELOAD_DEBOUNCE_MS);
    await h.gateway.settled();
    if ((await configStatus(h)) !== mark.status) return;
  }
  throw new Error('the Gateway did not read the Config again');
}

/** Writes the Config as a person would, then waits until the Gateway has read it. */
export async function editConfig(
  h: Harness,
  config: Record<string, unknown> | string,
) {
  const mark = await markConfig(h);
  await writeFile(
    join(h.dir, 'universal-mcp', 'config.jsonc'),
    typeof config === 'string' ? config : JSON.stringify(config),
  );
  await untilReloaded(h, mark);
}

/** The URL a fetch was called with, whether it got a string, a URL or a Request. */
export function urlOf(input: Parameters<typeof fetch>[0]): string {
  return input instanceof Request ? input.url : input.toString();
}
