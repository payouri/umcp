import {
  constants,
  mkdirSync,
  readFileSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs';
import { readFile, rmdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

const CGROUP_ROOT = '/sys/fs/cgroup';
const SELF_CGROUP = '/proc/self/cgroup';
/** The leaf systemd puts the MainPID in: the unit's `DelegateSubgroup=`. */
const GATEWAY_LEAF = 'gateway';
const POLL_MS = 20;
/** Past a `cgroup.kill`, a process that stays is stuck in the kernel. */
const EMPTY_DEADLINE_MS = 10_000;

export interface CgroupOptions {
  /** Where the cgroup v2 hierarchy is mounted. */
  root?: string;
  /** The file that names the cgroup of this process. */
  selfFile?: string;
}

/**
 * The directory that holds the `srv-<name>` sub-cgroups, or undefined when the
 * Gateway has no delegation. It has one when systemd put it in the `gateway`
 * leaf of a unit that delegates (`Delegate=yes`, `DelegateSubgroup=gateway`),
 * and the leaf's parent accepts a new child. Anything else, such as a shell in
 * a user slice, falls back to the process group: the leaf name is what tells
 * a delegation made for the Gateway from a directory the user merely owns.
 */
export function detectCgroupParent(
  options: CgroupOptions = {},
): string | undefined {
  const root = options.root ?? CGROUP_ROOT;
  try {
    const self = readFileSync(options.selfFile ?? SELF_CGROUP, 'utf8')
      .split('\n')
      .find((line) => line.startsWith('0::'))
      ?.slice(3);
    if (self === undefined || basename(self) !== GATEWAY_LEAF) return undefined;
    const parent = join(root, dirname(self));
    const probe = join(parent, `.umcp-probe-${process.pid}`);
    mkdirSync(probe);
    rmdirSync(probe);
    // systemd hands the controllers over available but not enabled. The leaf
    // `gateway` holds the only process, so the parent may enable `memory` for
    // its children. Without it, a server only loses its `memory.max`.
    try {
      writeFileSync(join(parent, 'cgroup.subtree_control'), '+memory');
    } catch {
      // Not available, or already on.
    }
    return parent;
  } catch {
    return undefined;
  }
}

/**
 * Caps the memory of the `gateway` leaf, the Gateway's own cgroup. The servers
 * sit in sibling sub-cgroups, so the cap never reaches them.
 */
export async function limitLeafMemory(
  parent: string,
  bytes: number,
): Promise<void> {
  const leaf = join(parent, GATEWAY_LEAF);
  await writeFile(join(leaf, 'memory.max'), `${bytes}`);
  try {
    // Swap would let a leak sit past its ceiling instead of dying at it. The
    // file is opened without O_CREAT: on cgroupfs, creating a missing file
    // fails with EACCES, which would hide a missing file behind a real refusal.
    await writeFile(join(leaf, 'memory.swap.max'), '0', {
      flag: constants.O_WRONLY | constants.O_TRUNC,
    });
  } catch (error) {
    // No swap accounting on this kernel: nothing to keep out. Any other
    // failure leaves swap open, and the caller raises the Problem.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

/**
 * `memory.current` of the `gateway` leaf, minus the page cache that the kernel
 * drops before it kills: a finished install leaves a lot of it behind.
 */
export async function leafUsedMemoryBytes(
  parent: string,
): Promise<number | undefined> {
  const leaf = join(parent, GATEWAY_LEAF);
  try {
    const current = Number.parseInt(
      await readFile(join(leaf, 'memory.current'), 'utf8'),
      10,
    );
    const stat = await readFile(join(leaf, 'memory.stat'), 'utf8');
    const inactive = Number(/^inactive_file (\d+)$/m.exec(stat)?.[1] ?? 0);
    return Number.isFinite(current)
      ? Math.max(0, current - inactive)
      : undefined;
  } catch {
    return undefined;
  }
}

/** A sub-cgroup of one server, made before its process is exec'd. */
export interface ServerCgroup {
  readonly dir: string;
  /** Sends `signal` to each pid of the cgroup, or `cgroup.kill` for `SIGKILL`. */
  kill(signal: 'SIGTERM' | 'SIGKILL'): void;
  /** Resolves once the cgroup is empty and removed. */
  release(): Promise<void>;
  memoryBytes(): Promise<number | undefined>;
}

/**
 * Makes `srv-<name>`. A name already taken by an instance that is still
 * draining gets `.<n>` after it: a dot never occurs in an entry name, so two
 * servers cannot meet on the same directory.
 */
export function createServerCgroup(
  parent: string,
  name: string,
  memoryMaxBytes: number | undefined,
): ServerCgroup {
  let dir = join(parent, `srv-${name}`);
  for (let attempt = 2; ; attempt++) {
    try {
      mkdirSync(dir);
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || attempt > 99) {
        throw error;
      }
      dir = join(parent, `srv-${name}.${attempt}`);
    }
  }
  try {
    if (memoryMaxBytes !== undefined) {
      writeFileSync(join(dir, 'memory.max'), `${memoryMaxBytes}`);
      // The whole server dies at the ceiling, not one of its processes.
      writeFileSync(join(dir, 'memory.oom.group'), '1');
      try {
        // Swap would let a server sit past its ceiling instead of dying at it.
        writeFileSync(join(dir, 'memory.swap.max'), '0');
      } catch {
        // No swap accounting on this kernel: nothing to keep out.
      }
    }
  } catch (error) {
    rmdirSync(dir);
    throw error;
  }
  return cgroupAt(dir);
}

const populated = async (dir: string): Promise<boolean> => {
  try {
    const events = await readFile(join(dir, 'cgroup.events'), 'utf8');
    return /^populated 1$/m.test(events);
  } catch {
    // The directory is gone: nothing is left in it.
    return false;
  }
};

function cgroupAt(dir: string): ServerCgroup {
  let released: Promise<void> | undefined;
  return {
    dir,
    kill(signal) {
      if (signal === 'SIGKILL') {
        // `cgroup.kill` also reaches a process that forks while we signal.
        writeFile(join(dir, 'cgroup.kill'), '1').catch(() => {});
        return;
      }
      let pids: string[];
      try {
        pids = readFileSync(join(dir, 'cgroup.procs'), 'utf8')
          .split('\n')
          .filter(Boolean);
      } catch {
        return;
      }
      for (const pid of pids) {
        try {
          process.kill(Number(pid), signal);
        } catch {
          // It ended since the read.
        }
      }
    },
    release() {
      released ??= (async () => {
        const deadline = Date.now() + EMPTY_DEADLINE_MS;
        while (await populated(dir)) {
          if (Date.now() > deadline) {
            throw new Error(`the processes of ${dir} did not end`);
          }
          await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        }
        await rmdir(dir).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        });
      })();
      return released;
    },
    async memoryBytes() {
      try {
        const bytes = Number.parseInt(
          await readFile(join(dir, 'memory.current'), 'utf8'),
          10,
        );
        return Number.isFinite(bytes) ? bytes : undefined;
      } catch {
        return undefined;
      }
    },
  };
}
