import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, watch } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { seedVault } from '../packages/e2e/src/vault-seed.ts';

export const DEFAULT_DEV_PORT = 7338;

const root = resolve(import.meta.dir, '..');
const devDir = join(root, '.dev');
const tokenFile = join(devDir, 'token');
const binary = join(devDir, 'umcp');

export function parseDevPort(args: string[]): number {
  const { values } = parseArgs({
    args,
    options: { port: { type: 'string' } },
    strict: true,
  });
  const port =
    values.port === undefined ? DEFAULT_DEV_PORT : Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('--port must be an integer from 1 to 65535');
  }
  return port;
}

// The page and the sheet of the UI sit beside its src/, and the build reads both.
const UI_FILES = ['ui/index.html', 'ui/styles.css'].map((file) =>
  file.replaceAll('/', sep),
);

/** Whether a path under packages/ is a source compiled into the binary. */
export function needsRebuild(path: string): boolean {
  if (UI_FILES.includes(path)) return true;
  const parts = path.split(sep);
  if (parts.includes('node_modules') || !parts.includes('src')) return false;
  if (/\.test\.tsx?$/.test(path)) return false;
  return /\.(ts|tsx|css|html)$/.test(path);
}

async function ensureDevHome(): Promise<string> {
  if (existsSync(tokenFile)) return (await readFile(tokenFile, 'utf8')).trim();
  const home = join(devDir, 'universal-mcp');
  await mkdir(home, { recursive: true });
  const config = join(home, 'config.jsonc');
  if (!existsSync(config)) {
    await writeFile(config, '{ "mcpServers": {} }\n', { mode: 0o600 });
  }
  const token = randomBytes(24).toString('base64url');
  // Only `umcp install` creates a first Jeton, and it seals the key with
  // systemd-creds. The e2e seed writes a plain key file, which serve reads
  // when no $CREDENTIALS_DIRECTORY is set.
  await seedVault(devDir, {}, { dev: token });
  await writeFile(tokenFile, `${token}\n`, { mode: 0o600 });
  return token;
}

interface Server {
  child: ChildProcess;
  exited: Promise<void>;
}

function startServer(port: number): Server {
  const child = spawn(
    binary,
    ['serve', '--port', String(port), '--log-format', 'pretty'],
    {
      cwd: root,
      stdio: 'inherit',
      env: {
        ...process.env,
        XDG_CONFIG_HOME: devDir,
        XDG_STATE_HOME: devDir,
        XDG_DATA_HOME: devDir,
      },
    },
  );
  const exited = new Promise<void>((done) => child.once('exit', () => done()));
  return { child, exited };
}

async function stopServer(server: Server | undefined): Promise<void> {
  if (server === undefined) return;
  if (server.child.exitCode === null && server.child.signalCode === null) {
    server.child.kill('SIGTERM');
  }
  await server.exited;
}

function build(): Promise<boolean> {
  const child = spawn(process.execPath, ['run', 'build', '--dev'], {
    cwd: root,
    stdio: 'inherit',
  });
  return new Promise((done) => child.once('exit', (code) => done(code === 0)));
}

async function main(): Promise<void> {
  const port = parseDevPort(process.argv.slice(2));
  const token = await ensureDevHome();
  let server: Server | undefined;
  let queue = Promise.resolve();

  const restart = (): void => {
    queue = queue.then(async () => {
      await stopServer(server);
      server = undefined;
      if (!(await build())) {
        process.stderr.write(
          'dev: build failed, waiting for the next change\n',
        );
        return;
      }
      server = startServer(port);
      process.stdout.write(
        `dev: UI http://127.0.0.1:${port}/ui/ · Jeton ${token} · data in .dev/\n`,
      );
    });
  };

  let pending: ReturnType<typeof setTimeout> | undefined;
  watch(join(root, 'packages'), { recursive: true }, (_event, file) => {
    if (file === null || !needsRebuild(file)) return;
    clearTimeout(pending);
    pending = setTimeout(restart, 200);
  });

  const shutdown = (): void => {
    queue = queue.then(() => stopServer(server)).then(() => process.exit(0));
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  restart();
}

if (import.meta.main) await main();
