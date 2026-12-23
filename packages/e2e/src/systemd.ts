import { execFile, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { freePort, TOKEN } from './harness.ts';
import { umcpBin } from './umcp-bin.ts';
import { seedVault } from './vault-seed.ts';

/** What a command printed (stdout then stderr, trimmed) and how it ended. */
export function run(
  command: string,
  args: string[],
): Promise<{ out: string; code: number }> {
  return new Promise((resolve) => {
    execFile(command, args, (error, stdout, stderr) => {
      const code =
        error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
      resolve({ out: `${stdout}${stderr}`.trim(), code });
    });
  });
}

export const systemctl = (...args: string[]) =>
  run('systemctl', ['--user', ...args]);

/** Whether a `systemd --user` manager answers. */
export async function hasUserManager(): Promise<boolean> {
  return (await systemctl('show', '-p', 'Version')).code === 0;
}

/** One property of a unit, read with `systemctl show`. */
export async function unitProperty(
  unit: string,
  name: string,
): Promise<string> {
  return (await systemctl('show', unit, '-p', name, '--value')).out;
}

// The binary embeds the unit text it installs. Reading it from there keeps e2e
// out of the sources of the other packages.
const UNIT_START = Buffer.from('[Unit]\nDescription=Gateway MCP universel');
const UNIT_LINE = /^(\[\w+\]|[A-Za-z]+=.*|#.*|)$/;

async function embeddedUnit(): Promise<string> {
  const binary = await readFile(umcpBin());
  const start = binary.indexOf(UNIT_START);
  if (start < 0) throw new Error('umcp.service is not embedded in the binary');
  const lines: string[] = [];
  for (const line of binary
    .toString('utf8', start, start + 16384)
    .split('\n')) {
    if (!UNIT_LINE.test(line)) break;
    lines.push(line);
  }
  return lines.join('\n');
}

// Left to the test's own unit: the command, the credential and the paths that
// only make sense under a real home. The writable paths are replaced by the
// test directory.
const NOT_REUSED = new Set([
  'ExecStart',
  'LoadCredentialEncrypted',
  'StateDirectory',
  'ReadWritePaths',
]);

/**
 * The `[Service]` directives of the shipped `umcp.service` as `-p` properties,
 * minus what `NOT_REUSED` lists, plus a `ReadWritePaths=` on `writableDir`.
 * A test runs the Gateway under the real sandbox with these, and puts its own
 * overrides after them (the last `-p` of a property wins).
 */
export async function shippedUnitProperties(
  writableDir: string,
): Promise<string[]> {
  const text = await embeddedUnit();
  const properties: string[] = [];
  let inService = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (line.startsWith('[')) {
      inService = line === '[Service]';
      continue;
    }
    if (!inService || line === '' || line.startsWith('#')) continue;
    const name = line.slice(0, line.indexOf('='));
    if (!NOT_REUSED.has(name)) properties.push(line);
  }
  properties.push(`ReadWritePaths=${writableDir}`);
  return properties;
}

export interface TransientUnit {
  dir: string;
  port: number;
  /** `http://127.0.0.1:<port>`, no trailing slash. */
  origin: string;
  /** Stops the unit, clears its failed state and removes the directory. */
  stop(): Promise<void>;
}

/**
 * Starts the compiled binary as a transient `systemd --user` unit, on a free
 * port, with a Config and a Vault seeded in a fresh XDG directory. `properties`
 * are the `-p` settings of the unit; `env` adds to its environment.
 *
 * With `shippedSandbox`, the unit also gets the directives of the shipped
 * `umcp.service` (sandbox, watchdog, Delegate=), before `properties`, which
 * override them. `PrivateTmp=` hides the host's `/tmp`, so the directory is
 * made under `XDG_RUNTIME_DIR` instead, and it is the one writable path.
 */
export async function startTransientUnit(options: {
  unit: string;
  mcpServers?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  properties: string[];
  shippedSandbox?: boolean;
  env?: Record<string, string>;
}): Promise<TransientUnit> {
  // Under the sandbox, `PrivateTmp=` hides the host's `/tmp`: the user runtime
  // directory (a tmpfs of the same user, never private) holds it instead.
  const root =
    options.shippedSandbox === true
      ? (process.env.XDG_RUNTIME_DIR ?? tmpdir())
      : tmpdir();
  const dir = await mkdtemp(join(root, 'umcp-e2e-unit-'));
  const stop = async () => {
    await systemctl('stop', options.unit);
    await systemctl('reset-failed', options.unit);
    await rm(dir, { recursive: true, force: true });
  };
  try {
    await mkdir(join(dir, 'universal-mcp'), { recursive: true });
    await writeFile(
      join(dir, 'universal-mcp', 'config.jsonc'),
      JSON.stringify({
        mcpServers: options.mcpServers ?? {},
        settings: options.settings,
      }),
    );
    await seedVault(dir, {}, { e2e: TOKEN });
    const port = await freePort();
    const env: Record<string, string | undefined> = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      XDG_CONFIG_HOME: dir,
      XDG_STATE_HOME: dir,
      XDG_DATA_HOME: dir,
      ...options.env,
    };
    const properties = [
      ...(options.shippedSandbox === true
        ? await shippedUnitProperties(dir)
        : []),
      ...options.properties,
    ];
    const args = [
      '--user',
      '--quiet',
      `--unit=${options.unit}`,
      ...properties.flatMap((property) => ['-p', property]),
      ...Object.entries(env).flatMap(([key, value]) =>
        value === undefined ? [] : [`--setenv=${key}=${value}`],
      ),
      umcpBin(),
      'serve',
      '--port',
      `${port}`,
    ];
    const code = await new Promise<number | null>((done) =>
      spawn('systemd-run', args, { stdio: 'inherit' }).once('exit', done),
    );
    if (code !== 0)
      throw new Error(`systemd-run exited with ${code ?? 'a signal'}`);
    return { dir, port, origin: `http://127.0.0.1:${port}`, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
