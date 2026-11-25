import type { ExitStatus, SpawnedProcess, SpawnOptions } from '../platform.ts';

const encoder = new TextEncoder();

/**
 * Process-group mode: the child leads its own group, so signalling the group
 * reaches wrappers such as `npm exec` and everything they started.
 */
export function spawn(options: SpawnOptions): SpawnedProcess {
  // stdin is a stream we feed, not Bun's FileSink: a FileSink that hits EPIPE
  // reports it as an unhandled rejection no `catch` can reach, and would take
  // the Gateway down. A closed stream only makes `enqueue` throw.
  let stdin!: ReadableStreamDefaultController<Uint8Array>;
  const child = Bun.spawn([options.command, ...options.args], {
    cwd: options.cwd,
    env: { ...options.env },
    stdin: new ReadableStream<Uint8Array>({
      start(controller) {
        stdin = controller;
      },
    }),
    stdout: 'pipe',
    stderr: 'pipe',
    detached: true,
  });

  let ended = false;
  const exited: Promise<ExitStatus> = child.exited.then((code) => {
    ended = true;
    const signal = child.signalCode === null ? null : String(child.signalCode);
    return { code: signal === null ? code : null, signal };
  });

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
    kill(signal = 'SIGTERM') {
      try {
        process.kill(-child.pid, signal);
      } catch {
        // The group is already gone.
      }
    },
  };
}
