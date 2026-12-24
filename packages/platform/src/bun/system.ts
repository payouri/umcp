import type { ClaudeCli, Launchd, Systemd } from '../platform.ts';
import { CREDENTIAL_NAME, decode, encodeKey } from './master-key.ts';

type Env = Readonly<Record<string, string | undefined>>;

interface Finished {
  code: number;
  stdout: string;
  stderr: string;
}

async function run(
  command: string,
  args: readonly string[],
  env: Env,
  stdin?: string,
): Promise<Finished> {
  const child = Bun.spawn([command, ...args], {
    env: Object.fromEntries(
      Object.entries(env).filter(
        (entry): entry is [string, string] => entry[1] !== undefined,
      ),
    ),
    stdin: stdin === undefined ? 'ignore' : new TextEncoder().encode(stdin),
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, stdout, stderr };
}

async function runChecked(
  command: string,
  args: readonly string[],
  env: Env,
  stdin?: string,
): Promise<Finished> {
  const finished = await run(command, args, env, stdin);
  if (finished.code !== 0) {
    const label = [command, ...args].join(' ');
    throw new Error(`${label} failed: ${finished.stderr.trim()}`);
  }
  return finished;
}

const UNKNOWN_UNIT = /does not exist|not loaded|not found/i;

export function createSystemd(env: Env): Systemd {
  const systemctl = (...args: string[]) =>
    runChecked('systemctl', ['--user', ...args], env);
  return {
    async version() {
      // Bun.spawn throws when the command does not exist.
      const finished = await run('systemctl', ['--version'], env).catch(
        () => undefined,
      );
      if (finished?.code !== 0) return undefined;
      const major = /^systemd (\d+)/.exec(finished.stdout)?.[1];
      return major === undefined ? undefined : Number(major);
    },
    async daemonReload() {
      await systemctl('daemon-reload');
    },
    async isActive(unit) {
      const finished = await run(
        'systemctl',
        ['--user', 'is-active', '--quiet', unit],
        env,
      );
      return finished.code === 0;
    },
    async enableNow(unit) {
      await systemctl('enable', '--now', unit);
    },
    async restart(unit) {
      await systemctl('restart', unit);
    },
    async disableNow(unit) {
      const finished = await run(
        'systemctl',
        ['--user', 'disable', '--now', unit],
        env,
      );
      if (finished.code !== 0 && !UNKNOWN_UNIT.test(finished.stderr)) {
        throw new Error(
          `systemctl --user disable --now ${unit} failed: ${finished.stderr.trim()}`,
        );
      }
    },
    async enableLinger() {
      await runChecked('loginctl', ['enable-linger'], env);
    },
  };
}

/** The user's `launchd` domain, `gui/<uid>`: where a LaunchAgent lives. */
const guiDomain = () => `gui/${process.getuid?.() ?? 0}`;

const UNKNOWN_SERVICE = /could not find|no such process|not found/i;

/** Above the Gateway's drain cap, so a draining Gateway has time to exit. */
const BOOTOUT_WAIT_MS = 15_000;
const BOOTOUT_POLL_MS = 100;

export function createLaunchd(env: Env): Launchd {
  const launchctl = (...args: string[]) => runChecked('launchctl', args, env);
  const isLoaded = async (label: string) => {
    const finished = await run(
      'launchctl',
      ['print', `${guiDomain()}/${label}`],
      env,
    );
    return finished.code === 0;
  };
  return {
    async bootstrap(plist) {
      await launchctl('bootstrap', guiDomain(), plist);
    },
    async bootout(label) {
      const finished = await run(
        'launchctl',
        ['bootout', `${guiDomain()}/${label}`],
        env,
      );
      if (finished.code !== 0 && !UNKNOWN_SERVICE.test(finished.stderr)) {
        throw new Error(
          `launchctl bootout ${label} failed: ${finished.stderr.trim()}`,
        );
      }
      // launchctl bootout can return while launchd still tears the job down,
      // and a bootstrap made then fails with "5: Input/output error".
      const deadline = Date.now() + BOOTOUT_WAIT_MS;
      while (await isLoaded(label)) {
        if (Date.now() > deadline) {
          throw new Error(
            `launchctl bootout ${label}: the agent is still loaded after ${BOOTOUT_WAIT_MS / 1000}s`,
          );
        }
        await Bun.sleep(BOOTOUT_POLL_MS);
      }
    },
  };
}

export function createClaudeCli(env: Env): ClaudeCli {
  return {
    available: () =>
      Promise.resolve(Bun.which('claude', { PATH: env.PATH }) !== null),
    async hasMcpEntry(name) {
      const finished = await run('claude', ['mcp', 'get', name], env);
      return finished.code === 0;
    },
    async addHttpMcpEntry(entry) {
      await runChecked(
        'claude',
        [
          'mcp',
          'add',
          '--transport',
          'http',
          '--scope',
          'user',
          entry.name,
          entry.url,
          '--header',
          entry.header,
        ],
        env,
      );
    },
  };
}

const credsArgs = (verb: 'encrypt' | 'decrypt', ...files: string[]) => [
  '--user',
  verb,
  `--name=${CREDENTIAL_NAME}`,
  ...files,
];

export async function sealMasterKey(
  env: Env,
  key: Uint8Array,
  path: string,
): Promise<void> {
  await runChecked(
    'systemd-creds',
    credsArgs('encrypt', '-', path),
    env,
    encodeKey(key),
  );
}

export async function unsealMasterKey(
  env: Env,
  path: string,
): Promise<Uint8Array> {
  const finished = await runChecked(
    'systemd-creds',
    credsArgs('decrypt', path, '-'),
    env,
  );
  return decode(finished.stdout, path);
}
