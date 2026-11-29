import { type ChildProcess, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ClientOptions } from '@modelcontextprotocol/client';
import { umcpBin } from './umcp-bin.ts';
import { seedVault } from './vault-seed.ts';

export const TOKEN = 'e2e-token';

/**
 * The only revision the Gateway serves to Sessions. A pin, not `auto`: a
 * quiet fallback to `initialize` would hide a gap.
 */
export const SESSION_REVISION = {
  versionNegotiation: { mode: { pin: '2026-07-28' } },
} satisfies ClientOptions;

const echoServerPath = join(import.meta.dir, '../fixtures/echo-server.ts');

/** The `mcpServers` entry of the echo fixture, which lives in this package. */
export const echoMcpServers = {
  echo: { command: process.execPath, args: [echoServerPath] },
};

const hogServerPath = join(import.meta.dir, '../fixtures/hog-server.ts');

/** The `mcpServers` entry of the fixture that grabs memory, under `memoryMax`. */
export const hogMcpServers = (memoryMax: string) => ({
  hog: { command: process.execPath, args: [hogServerPath], memoryMax },
});

/** The `server` field of every log line with this event. */
export function serversWithEvent(output: string, event: string): string[] {
  const servers: string[] = [];
  for (const line of output.split('\n')) {
    if (!line.includes(`"event":"${event}"`)) continue;
    try {
      const { server } = JSON.parse(line.slice(line.indexOf('{'))) as {
        server?: unknown;
      };
      if (typeof server === 'string') servers.push(server);
    } catch {
      // not a whole JSON line
    }
  }
  return servers;
}

/** The server names listed by the `gateway.started` line, or undefined if it is not there yet. */
export function startedServers(output: string): string[] | undefined {
  for (const line of output.split('\n')) {
    if (!line.includes('"event":"gateway.started"')) continue;
    try {
      const { servers } = JSON.parse(line.slice(line.indexOf('{'))) as {
        servers?: unknown;
      };
      if (Array.isArray(servers)) return servers.map(String);
    } catch {
      // not a whole JSON line
    }
  }
  return undefined;
}

export interface RunningBinary {
  /** `http://127.0.0.1:<port>`, no trailing slash. */
  origin: string;
  token: string;
  /** The directory used for every XDG variable of the binary. */
  dir: string;
  /** The MainPID: what a resource test reads from `/proc`. */
  pid: number;
  /** Everything the binary wrote on stdout and stderr so far. */
  output(): string;
  stop(): Promise<void>;
}

export interface StartOptions {
  /** The `mcpServers` of the Config the binary starts with. */
  mcpServers?: Record<string, unknown>;
  /**
   * The whole Config file, as text, in place of `mcpServers`. Its servers are
   * not checked at start: the caller decides what it expects of them.
   */
  configText?: string;
  /** The binary's `PATH`, in place of the test's own. */
  path?: string;
  /**
   * The XDG directory of a previous binary, to start the same installation
   * again. The caller owns it: `stop` leaves it in place.
   */
  dir?: string;
  /** Secrets already in the Vault when the binary starts, by name. */
  secrets?: Record<string, string>;
  /**
   * Whether to accept `degraded` as the answer that says the Gateway is up:
   * an entry that lacks a Secret keeps `/health` there on purpose.
   */
  allowDegraded?: boolean;
}

/** A port nobody listens on right now. The caller binds it soon, so the race is short. */
export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  await new Promise((done) => server.close(done));
  if (address === null || typeof address === 'string') {
    throw new Error('no free port');
  }
  return address.port;
}

/**
 * Polls `check` until it returns something other than `undefined`. A check
 * that throws counts as not ready yet.
 */
export async function waitFor<T>(
  check: () => T | undefined | Promise<T | undefined>,
  what: string,
  { ms = 20_000, stepMs = 25 }: { ms?: number; stepMs?: number } = {},
): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await Promise.resolve()
      .then(check)
      .catch(() => undefined);
    if (found !== undefined) return found;
    if (Date.now() > deadline) throw new Error(`timed out: ${what}`);
    await sleep(stepMs);
  }
}

/** Starts the compiled binary on a free port and waits until it has discovered its servers. */
export async function startBinary(
  options: StartOptions = {},
): Promise<RunningBinary> {
  const dir = options.dir ?? (await mkdtemp(join(tmpdir(), 'umcp-e2e-')));
  const removeDir = () =>
    options.dir === undefined
      ? rm(dir, { recursive: true, force: true })
      : Promise.resolve();
  await mkdir(join(dir, 'universal-mcp'), { recursive: true });
  await writeFile(
    join(dir, 'universal-mcp', 'config.jsonc'),
    options.configText ??
      JSON.stringify({ mcpServers: options.mcpServers ?? {} }),
  );

  // The binary has no other way to get a first Jeton before `umcp install` exists.
  await seedVault(dir, options.secrets ?? {}, { e2e: TOKEN });

  const port = await freePort();
  const child: ChildProcess = spawn(umcpBin(), ['serve', '--port', `${port}`], {
    env: {
      PATH: options.path ?? process.env.PATH,
      HOME: process.env.HOME,
      XDG_CONFIG_HOME: dir,
      XDG_STATE_HOME: dir,
      XDG_DATA_HOME: dir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  const exited = new Promise<void>((done) => child.once('exit', () => done()));

  const origin = `http://127.0.0.1:${port}`;
  const stop = async () => {
    if (child.exitCode === null) child.kill('SIGTERM');
    await exited;
    await removeDir();
  };

  const deadline = Date.now() + 15_000;
  for (;;) {
    if (child.exitCode !== null) {
      await removeDir();
      throw new Error(`umcp exited early:\n${output}`);
    }
    try {
      const response = await fetch(`${origin}/health`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      // `/health` is `degraded` until the Gateway has read its Config. The
      // `gateway.started` line is still awaited, only to read its server list
      // below: stdout can reach us after the `/health` answer.
      if (response.ok) {
        const body = (await response.json()) as { status?: string };
        if (
          (body.status === 'ok' || options.allowDegraded === true) &&
          startedServers(output) !== undefined
        ) {
          break;
        }
      }
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) {
      await stop();
      throw new Error(`umcp did not start:\n${output}`);
    }
    await new Promise((done) => setTimeout(done, 100));
  }

  // Every configured server is in the `gateway.started` line, then discovered
  // in the background: its tools are listed once that has ended.
  const expected = Object.keys(options.mcpServers ?? {});
  const started = startedServers(output) ?? [];
  const missing = expected.filter((name) => !started.includes(name));
  if (missing.length > 0) {
    await stop();
    throw new Error(`umcp did not load ${missing.join(', ')}:\n${output}`);
  }
  for (;;) {
    const failed = expected.filter((name) =>
      serversWithEvent(output, 'discovery.failed').includes(name),
    );
    if (failed.length > 0) {
      await stop();
      throw new Error(`umcp did not start ${failed.join(', ')}:\n${output}`);
    }
    if (
      expected.every((name) =>
        serversWithEvent(output, 'discovery.completed').includes(name),
      )
    ) {
      break;
    }
    if (Date.now() > deadline + 15_000) {
      await stop();
      throw new Error(
        `umcp did not discover ${expected.join(', ')}:\n${output}`,
      );
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  return {
    origin,
    dir,
    token: TOKEN,
    pid: child.pid as number,
    output: () => output,
    stop,
  };
}
