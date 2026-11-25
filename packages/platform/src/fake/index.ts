import { PassThrough, type Readable, type Writable } from 'node:stream';
import type {
  ExitStatus,
  HttpServer,
  Platform,
  ServeOptions,
  SpawnedProcess,
  SpawnOptions,
} from '../platform.ts';

export interface FakeProcessIo {
  command: string;
  args: readonly string[];
  env: Readonly<Record<string, string>>;
  /** What the Gateway writes to the child. */
  stdin: Readable;
  /** What the child says to the Gateway. */
  stdout: Writable;
  stderr: Writable;
  /** Ends the fake process the way a crash would. */
  exit: (code: number) => void;
}

/** The behaviour of a fake process, keyed by command name. */
export type FakeProgram = (io: FakeProcessIo) => void | Promise<void>;

export interface FakePlatform extends Platform {
  /** One entry per spawn, in order: what tests count to prove sharing. */
  readonly spawned: SpawnOptions[];
  /** Number of fake processes that have not ended. */
  readonly running: number;
  /** Ports that `serve` refuses, as if another process held them. */
  readonly busyPorts: Set<number>;
  /** The options of the last `serve`, or undefined when nothing is served. */
  readonly served: ServeOptions | undefined;
  /** Sends a request through the served `fetch`, without any socket. */
  request(request: Request): Promise<Response>;
}

function toWebStream(source: Readable): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      source.on('data', (chunk: Buffer) =>
        controller.enqueue(new Uint8Array(chunk)),
      );
      source.on('end', () => controller.close());
    },
    cancel() {
      source.destroy();
    },
  });
}

export function createFakePlatform(
  programs: Record<string, FakeProgram> = {},
): FakePlatform {
  const spawned: SpawnOptions[] = [];
  let running = 0;
  let served: ServeOptions | undefined;
  const busyPorts = new Set<number>();
  let nextPid = 1000;

  const platform: FakePlatform = {
    spawned,
    busyPorts,
    get running() {
      return running;
    },
    get served() {
      return served;
    },
    request(request) {
      if (served === undefined) throw new Error('nothing is served');
      return Promise.resolve(served.fetch(request));
    },
    serve(options): Promise<HttpServer> {
      if (busyPorts.has(options.port)) {
        return Promise.reject(
          Object.assign(new Error(`port ${options.port} is in use`), {
            code: 'EADDRINUSE',
          }),
        );
      }
      served = options;
      return Promise.resolve({
        port: options.port,
        stop() {
          served = undefined;
          return Promise.resolve();
        },
      });
    },
    spawn(options): SpawnedProcess {
      const program = Object.hasOwn(programs, options.command)
        ? programs[options.command]
        : undefined;
      if (program === undefined) {
        throw Object.assign(new Error(`spawn ${options.command} ENOENT`), {
          code: 'ENOENT',
        });
      }
      spawned.push(options);
      running += 1;

      const stdin = new PassThrough();
      const stdout = new PassThrough();
      const stderr = new PassThrough();
      let ended = false;
      let settle: (status: ExitStatus) => void = () => {};
      const exited = new Promise<ExitStatus>((resolve) => {
        settle = resolve;
      });
      const end = (status: ExitStatus) => {
        if (ended) return;
        ended = true;
        running -= 1;
        stdout.end();
        stderr.end();
        stdin.destroy();
        settle(status);
      };

      void Promise.resolve(
        program({
          command: options.command,
          args: options.args,
          env: options.env,
          stdin,
          stdout,
          stderr,
          exit: (code) => end({ code, signal: null }),
        }),
      ).catch(() => end({ code: 1, signal: null }));

      return {
        pid: nextPid++,
        stdout: toWebStream(stdout),
        stderr: toWebStream(stderr),
        exited,
        write(data) {
          if (!ended) stdin.write(data);
          return Promise.resolve();
        },
        kill(signal = 'SIGTERM') {
          end({ code: null, signal });
        },
      };
    },
  };
  return platform;
}
