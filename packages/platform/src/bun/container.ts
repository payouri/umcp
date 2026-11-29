import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const CGROUP_ROOT = '/sys/fs/cgroup';
const PROC_ROOT = '/proc';

export interface ContainerMemoryOptions {
  /** Where the cgroup v2 hierarchy is mounted. */
  root?: string;
  /** Where the process table is mounted. */
  procRoot?: string;
}

/**
 * `memory.current` of the cgroup that holds `pid`, the init process of a
 * container (found by the Gateway with `docker inspect`). dockerd puts each container in a cgroup of its own, under
 * `system.slice` or `docker/` depending on its cgroup driver: the path is read
 * from the process rather than guessed.
 */
export async function cgroupMemoryOfPid(
  pid: number,
  options: ContainerMemoryOptions = {},
): Promise<number | undefined> {
  try {
    const own = (
      await readFile(
        join(options.procRoot ?? PROC_ROOT, String(pid), 'cgroup'),
        'utf8',
      )
    )
      .split('\n')
      .find((line) => line.startsWith('0::'))
      ?.slice(3);
    if (own === undefined || own === '/') return undefined;
    const bytes = Number.parseInt(
      await readFile(
        join(options.root ?? CGROUP_ROOT, own, 'memory.current'),
        'utf8',
      ),
      10,
    );
    return Number.isNaN(bytes) ? undefined : bytes;
  } catch {
    return undefined;
  }
}
