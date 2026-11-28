import { randomBytes } from 'node:crypto';
import { access, mkdir, rm } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Platform } from '@umcp/platform';
import { DEFAULT_PORT } from '../serve.ts';
import { writeFileAtomic } from './files.ts';
import { AGENT_LABEL, type installPaths, UNIT_NAME } from './paths.ts';
import { renderPlist } from './plist.ts';
import unit from './umcp.service' with { type: 'text' };

type Paths = ReturnType<typeof installPaths>;
type Print = (text: string) => void;

/** What `install` and `uninstall` do to the service: a systemd unit on Linux, a LaunchAgent on macOS. */
export interface ServiceManager {
  /** Whether the service reads `environment.d`, where `--token-to environment.d` writes. */
  readonly readsEnvironmentD: boolean;
  /** Writes the unit or the plist. */
  write(): Promise<void>;
  /** The master key the service will read, made on first use. */
  masterKey(print: Print): Promise<Uint8Array>;
  /** Starts the service on the files just written, or restarts it. Returns its name, as printed. */
  start(atBoot: boolean, print: Print): Promise<string>;
  /** Stops the service and removes its file. Returns its name, as printed. */
  remove(): Promise<string>;
  /** Erases the master key where `--purge` does not already erase it as a file. */
  purgeMasterKey(): Promise<void>;
}

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

function systemdService(platform: Platform, paths: Paths): ServiceManager {
  return {
    readsEnvironmentD: true,
    write: () => writeFileAtomic(paths.unit, unit, 0o644),
    async masterKey(print) {
      if (!(await exists(paths.sealedKey))) {
        await mkdir(dirname(paths.sealedKey), { recursive: true, mode: 0o700 });
        await platform.sealMasterKey(
          new Uint8Array(randomBytes(32)),
          paths.sealedKey,
        );
        print(`Master key sealed in ${paths.sealedKey}\n`);
      }
      return platform.unsealMasterKey(paths.sealedKey);
    },
    async start(atBoot) {
      await platform.systemd.daemonReload();
      if (await platform.systemd.isActive(UNIT_NAME)) {
        await platform.systemd.restart(UNIT_NAME);
      } else {
        await platform.systemd.enableNow(UNIT_NAME);
      }
      if (atBoot) await platform.systemd.enableLinger();
      return `service ${UNIT_NAME}`;
    },
    async remove() {
      await platform.systemd.disableNow(UNIT_NAME);
      await rm(paths.unit, { force: true });
      await platform.systemd.daemonReload();
      return `service ${UNIT_NAME}`;
    },
    purgeMasterKey: () => Promise.resolve(),
  };
}

function launchdService(platform: Platform, paths: Paths): ServiceManager {
  return {
    readsEnvironmentD: false,
    async write() {
      await mkdir(dirname(paths.log), { recursive: true });
      await writeFileAtomic(
        paths.plist,
        renderPlist({
          binary: paths.binary,
          log: paths.log,
          port: DEFAULT_PORT,
        }),
        0o644,
      );
    },
    masterKey: () => platform.keychainMasterKey(),
    async start(atBoot, print) {
      // A loaded agent keeps the plist it was loaded with: reload it to pick up this one.
      await platform.launchd.bootout(AGENT_LABEL);
      await platform.launchd.bootstrap(paths.plist);
      if (atBoot) {
        print('--at-boot does nothing on macOS: the agent starts at login\n');
      }
      return `agent ${AGENT_LABEL}`;
    },
    async remove() {
      await platform.launchd.bootout(AGENT_LABEL);
      await rm(paths.plist, { force: true });
      return `agent ${AGENT_LABEL}`;
    },
    purgeMasterKey: () => platform.deleteKeychainMasterKey(),
  };
}

/** The service manager of the host, picked once from `platform.os`. */
export function serviceManager(
  platform: Platform,
  paths: Paths,
): ServiceManager {
  return platform.os === 'darwin'
    ? launchdService(platform, paths)
    : systemdService(platform, paths);
}
