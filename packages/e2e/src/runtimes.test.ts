import { afterAll, beforeAll, expect, test } from 'bun:test';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { type RunningBinary, startBinary, waitFor } from './harness.ts';
import { umcpBin } from './umcp-bin.ts';

// The managed runtimes of spec section 8.4, downloaded by the compiled binary
// for the archive of the machine it runs on: `linux-arm64` on the arm64 runner
// of the CI. A new `npx` and a new `uvx` entry make the Gateway fetch node and
// uv from nodejs.org and GitHub, check their SHA-256 and unpack them. The
// packages the entries name do not matter here (they are not MCP servers, so
// their Discovery fails): the test stops at the runtimes.
const TARGET = `${process.platform}-${process.arch}`;
const NODE_VERSION = '26.13.1';
const UV_VERSION = '0.11.30';

let binary: RunningBinary;

beforeAll(async () => {
  if (!existsSync(umcpBin())) {
    throw new Error(`no binary at ${umcpBin()}: run "bun run build" first`);
  }
  binary = await startBinary({
    configText: JSON.stringify({
      mcpServers: {
        node: { command: 'npx', args: ['-y', 'is-odd@3.0.1'] },
        uv: { command: 'uvx', args: ['six==1.16.0'] },
      },
    }),
    allowDegraded: true,
  });
}, 30_000);
afterAll(async () => {
  await binary?.stop();
});

async function run(command: string, args: string[]): Promise<string> {
  const { stdout } = await promisify(execFile)(command, args);
  return stdout.trim();
}

test(`the binary downloads node and uv for ${TARGET}, and they run`, async () => {
  const installed = (runtime: string) => () =>
    binary
      .output()
      .match(
        new RegExp(
          `"event":"launch.runtime_installed".*"runtime":"${runtime}"`,
        ),
      )
      ? true
      : undefined;
  await waitFor(installed('node'), 'node installed', {
    ms: 150_000,
    stepMs: 250,
  });
  await waitFor(installed('uv'), 'uv installed', { ms: 150_000, stepMs: 250 });

  const runtimes = join(binary.dir, 'universal-mcp', 'runtimes');
  const node = join(runtimes, `node-${NODE_VERSION}`);
  const uv = join(runtimes, `uv-${UV_VERSION}`);
  expect(existsSync(join(node, '.umcp-installed'))).toBe(true);
  expect(existsSync(join(uv, '.umcp-installed'))).toBe(true);
  expect(await run(join(node, 'bin', 'node'), ['--version'])).toBe(
    `v${NODE_VERSION}`,
  );
  expect(await run(join(uv, 'uv'), ['--version'])).toContain(UV_VERSION);
}, 180_000);
