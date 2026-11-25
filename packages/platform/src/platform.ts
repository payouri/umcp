/**
 * The seam between the Gateway and the operating system. The Gateway only
 * knows this interface: the real implementation lives in `./bun`, and the
 * tests inject the fake from `./fake`.
 */

export interface SpawnOptions {
  command: string;
  args: readonly string[];
  /** The whole environment of the child: nothing is inherited. */
  env: Readonly<Record<string, string>>;
  cwd?: string;
}

export interface ExitStatus {
  /** `null` when a signal ended the process. */
  code: number | null;
  signal: string | null;
}

export interface SpawnedProcess {
  readonly pid: number;
  readonly stdout: ReadableStream<Uint8Array>;
  readonly stderr: ReadableStream<Uint8Array>;
  /**
   * Writes to the child's stdin. Never rejects with a broken-pipe error: a
   * child that went away is reported by `exited`, and the write is dropped.
   */
  write(data: string | Uint8Array): Promise<void>;
  /** Resolves once the process itself has ended, whatever the pipes did. */
  readonly exited: Promise<ExitStatus>;
  /** Signals the child and every process of its group. */
  kill(signal?: 'SIGTERM' | 'SIGKILL'): void;
}

/** The UI's HTML import, opaque to everything but the Bun platform. */
export type UiIndex = object;

export interface ServeOptions {
  port: number;
  /** Always loopback: the Gateway has no address option. */
  hostname: '127.0.0.1';
  fetch: (request: Request) => Response | Promise<Response>;
  /** Served on `/ui` and `/ui/*`, ahead of `fetch`, with no guard: public code. */
  ui?: UiIndex;
}

export interface HttpServer {
  readonly port: number;
  stop(): Promise<void>;
}

export interface Platform {
  /** Rejects with an `EADDRINUSE` error when the port is taken. */
  serve(options: ServeOptions): Promise<HttpServer>;
  spawn(options: SpawnOptions): SpawnedProcess;
}
