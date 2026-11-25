import type { ExitStatus, SpawnedProcess, SpawnOptions } from '../platform.ts';
import { createServerCgroup } from './cgroup.ts';

const encoder = new TextEncoder();
const POLL_MS = 20;
const GROUP_DEADLINE_MS = 10_000;

const alive = (pgid: number): boolean => {
  try {
    process.kill(-pgid, 0);
    return true;
  } catch (error) {
    // EPERM still means the group exists.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/**
 * Spawns one aggregated server. With a `cgroupParent` the child is placed
 * before its exec in its own sub-cgroup, and stopping it empties that cgroup.
 * Without one it leads its own process group, so signalling the group reaches
 * wrappers such as `npm exec` and everything they started.
 */
export function spawn(
  options: SpawnOptions,
  cgroupParent: string | undefined,
): SpawnedProcess {
  const cgroup =
    cgroupParent !== undefined && options.group !== undefined
      ? createServerCgroup(
          cgroupParent,
          options.group.name,
          options.group.memoryMaxBytes,
        )
      : undefined;

  // stdin is a stream we feed, not Bun's FileSink: a FileSink that hits EPIPE
  // reports it as an unhandled rejection no `catch` can reach, and would take
  // the Gateway down. A closed stream only makes `enqueue` throw.
  let stdin!: ReadableStreamDefaultController<Uint8Array>;
  let child: Bun.Subprocess<ReadableStream<Uint8Array>, 'pipe', 'pipe'>;
  try {
    child = Bun.spawn([options.command, ...options.args], {
      cwd: options.cwd,
      env: { ...options.env },
      stdin: new ReadableStream<Uint8Array>({
        start(controller) {
          stdin = controller;
        },
      }),
      stdout: 'pipe',
      stderr: 'pipe',
      ...(cgroup !== undefined
        ? { cgroup: cgroup.dir }
        : { detached: true as const }),
    });
  } catch (error) {
    // A command that does not exist leaves no cgroup behind.
    if (cgroup !== undefined) void cgroup.release().catch(() => {});
    throw error;
  }

  let ended = false;
  const exited: Promise<ExitStatus> = child.exited.then((code) => {
    ended = true;
    const signal = child.signalCode === null ? null : String(child.signalCode);
    return { code: signal === null ? code : null, signal };
  });

  const pgid = child.pid;
  let released: Promise<void> | undefined;
  const releaseGroup = (): Promise<void> => {
    released ??= (async () => {
      const deadline = Date.now() + GROUP_DEADLINE_MS;
      while (alive(pgid)) {
        if (Date.now() > deadline) {
          throw new Error(`process group ${pgid} did not end`);
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
    })();
    return released;
  };

  return {
    pid: child.pid,
    stdout: child.stdout,
    stderr: child.stderr,
    exited,
    write(data) {
      if (!ended) {
        try {
          stdin.enqueue(typeof data === 'string' ? encoder.encode(data) : data);
        } catch {
          // The child is gone; `exited` reports it, and the write is dropped.
        }
      }
      return Promise.resolve();
    },
    closeStdin() {
      try {
        stdin.close();
      } catch {
        // Already closed.
      }
    },
    kill(signal = 'SIGTERM') {
      if (cgroup !== undefined) {
        cgroup.kill(signal);
        return;
      }
      try {
        process.kill(-pgid, signal);
      } catch {
        // The group is already gone.
      }
    },
    release: () => (cgroup !== undefined ? cgroup.release() : releaseGroup()),
    memoryBytes: () =>
      cgroup !== undefined ? cgroup.memoryBytes() : Promise.resolve(undefined),
  };
}
