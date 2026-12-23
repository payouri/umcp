import { readFile } from 'node:fs/promises';
import type { HostOs, Isolation, Platform } from '../platform.ts';
import {
  type CgroupOptions,
  detectCgroupParent,
  leafUsedMemoryBytes,
  limitLeafMemory,
} from './cgroup.ts';
import { cgroupMemoryOfPid } from './container.ts';
import { download } from './download.ts';
import {
  deleteKeychainKey,
  ensureKeychainKey,
  readKeychainKey,
  type SecretStore,
} from './keychain.ts';
import { readMasterKey } from './master-key.ts';
import { run } from './run.ts';
import { serve } from './serve.ts';
import { spawn } from './spawn.ts';
import {
  createClaudeCli,
  createLaunchd,
  createSystemd,
  sealMasterKey,
  unsealMasterKey,
} from './system.ts';
import { createWatchdog } from './watchdog.ts';

export interface BunPlatformOptions {
  /** Where to look for a cgroup delegation: tests point it at a temporary tree. */
  cgroup?: CgroupOptions;
  /**
   * Where the master key comes from, and the environment of the `systemctl`,
   * `systemd-creds`, `loginctl` and `claude` commands. Defaults to the process
   * environment.
   */
  env?: Readonly<Record<string, string | undefined>>;
  home?: string;
  /** The Keychain, `Bun.secrets` by default. */
  secrets?: SecretStore;
  /** The operating system, the running one by default. */
  os?: HostOs;
}

async function ownPssBytes(): Promise<number | undefined> {
  try {
    const rollup = await readFile('/proc/self/smaps_rollup', 'utf8');
    const kib = /^Pss:\s+(\d+) kB$/m.exec(rollup)?.[1];
    return kib === undefined ? undefined : Number(kib) * 1024;
  } catch {
    return undefined;
  }
}

export function createBunPlatform(options: BunPlatformOptions = {}): Platform {
  const env = options.env ?? process.env;
  const cgroupParent = detectCgroupParent(options.cgroup);
  const isolation: Isolation =
    cgroupParent === undefined ? 'process-group' : 'cgroup';
  const secrets = () => options.secrets ?? Bun.secrets;
  return {
    os: options.os ?? (process.platform === 'darwin' ? 'darwin' : 'linux'),
    isolation,
    serve,
    run,
    download,
    spawn: (spawnOptions) => spawn(spawnOptions, cgroupParent),
    limitGatewayMemory: async (bytes) => {
      if (cgroupParent !== undefined)
        await limitLeafMemory(cgroupParent, bytes);
    },
    gatewayUsedMemoryBytes: async () =>
      cgroupParent === undefined
        ? undefined
        : leafUsedMemoryBytes(cgroupParent),
    gatewayPssBytes: ownPssBytes,
    cgroupMemoryOfPid: (pid) => cgroupMemoryOfPid(pid, options.cgroup),
    now: () => Date.now(),
    setTimer(callback, delayMs) {
      const handle = setTimeout(callback, delayMs);
      return { cancel: () => clearTimeout(handle) };
    },
    masterKey: () =>
      readMasterKey(env, options.home, () => readKeychainKey(secrets())),
    keychainMasterKey: () => ensureKeychainKey(secrets()),
    deleteKeychainMasterKey: () => deleteKeychainKey(secrets()),
    systemd: createSystemd(env),
    watchdog: createWatchdog(env),
    launchd: createLaunchd(env),
    claude: createClaudeCli(env),
    sealMasterKey: (key, path) => sealMasterKey(env, key, path),
    unsealMasterKey: (path) => unsealMasterKey(env, path),
  };
}
