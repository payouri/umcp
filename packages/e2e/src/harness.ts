import { type ChildProcess, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { umcpBin } from './umcp-bin.ts';

export const TOKEN = 'e2e-token';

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
    JSON.stringify({ mcpServers: options.mcpServers ?? {} }),
  );

  const port = await freePort();
  const child: ChildProcess = spawn(umcpBin(), ['serve', '--port', `${port}`], {
    env: {
      PATH: process.env.PATH,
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
      // `/health` answers as soon as the port is open, but `/mcp` is 503 until
      // the Gateway has launched its servers and logged `gateway.started`.
      if (response.ok && output.includes('"event":"gateway.started"')) break;
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) {
      await stop();
      throw new Error(`umcp did not start:\n${output}`);
    }
    await new Promise((done) => setTimeout(done, 100));
  }

  return {
    origin,
    token: TOKEN,
    pid: child.pid as number,
    output: () => output,
    stop,
  };
}
