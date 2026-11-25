import { type ChildProcess, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { umcpBin } from './umcp-bin.ts';

export const TOKEN = 'e2e-token';

const echoServerPath = join(import.meta.dir, '../fixtures/echo-server.ts');

/** The `mcpServers` entry of the echo fixture, which lives in this package. */
export const echoMcpServers = {
  echo: { command: process.execPath, args: [echoServerPath] },
};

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
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  await new Promise((done) => server.close(done));
  if (address === null || typeof address === 'string') {
    throw new Error('no free port');
  }
  return address.port;
}

/** Starts the compiled binary on a free port and waits until it has launched its servers. */
export async function startBinary(
  options: StartOptions = {},
): Promise<RunningBinary> {
  const dir = await mkdtemp(join(tmpdir(), 'umcp-e2e-'));
  await mkdir(join(dir, 'universal-mcp'));
  await writeFile(
    join(dir, 'universal-mcp', 'config.jsonc'),
    options.configText ??
      JSON.stringify({ mcpServers: options.mcpServers ?? {} }),
  );

  const port = await freePort();
  const child: ChildProcess = spawn(umcpBin(), ['serve', '--port', `${port}`], {
    env: {
      PATH: options.path ?? process.env.PATH,
      HOME: process.env.HOME,
      XDG_CONFIG_HOME: dir,
      UMCP_TOKEN: TOKEN,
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
    await rm(dir, { recursive: true, force: true });
  };

  const deadline = Date.now() + 15_000;
  for (;;) {
    if (child.exitCode !== null) {
      await rm(dir, { recursive: true, force: true });
      throw new Error(`umcp exited early:\n${output}`);
    }
    try {
      const response = await fetch(`${origin}/health`, {
        headers: { authorization: `Bearer ${TOKEN}` },
      });
      // `/health` is `degraded` until the Gateway has launched its servers. The
      // `gateway.started` line is still awaited, only to read its server list
      // below: stdout can reach us after the `/health` answer.
      if (response.ok) {
        const body = (await response.json()) as { status?: string };
        if (body.status === 'ok' && startedServers(output) !== undefined) break;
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

  // The Gateway leaves out a server that fails to start and still logs
  // `gateway.started`: every configured server must be in that line.
  const expected = Object.keys(options.mcpServers ?? {});
  const started = startedServers(output) ?? [];
  const missing = expected.filter((name) => !started.includes(name));
  if (missing.length > 0) {
    await stop();
    throw new Error(`umcp did not start ${missing.join(', ')}:\n${output}`);
  }

  return {
    origin,
    token: TOKEN,
    pid: child.pid as number,
    output: () => output,
    stop,
  };
}
