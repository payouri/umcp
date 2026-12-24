import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { PassThrough, type Readable, type Writable } from 'node:stream';
import type {
  ClaudeMcpHttpEntry,
  DownloadOptions,
  ExitStatus,
  HostOs,
  HttpServer,
  Isolation,
  Platform,
  RunOptions,
  RunResult,
  ServeOptions,
  SpawnedProcess,
  SpawnOptions,
  Timer,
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
  /**
   * What `memoryBytes` reports from now on, as `memory.current` would. A
   * server that holds on to memory sets it; the default is zero.
   */
  setMemory: (bytes: number) => void;
  /**
   * A process that does not hear its stdin close: the stop goes on to
   * `SIGTERM`. Call it before the stop begins.
   */
  ignoreStdinClose: () => void;
  /** A process that survives `SIGTERM`, so that only `SIGKILL` ends it. */
  ignoreSigterm: () => void;
}

/** The behaviour of a fake process, keyed by command name. */
export type FakeProgram = (io: FakeProcessIo) => void | Promise<void>;

export interface FakePlatformOptions {
  /** The system the fake reports: `linux` by default. */
  os?: HostOs;
  /** The mode the fake reports: `process-group` by default. */
  isolation?: Isolation;
  /** What `gatewayPssBytes` reports. */
  gatewayPssBytes?: number;
  /** The message `limitGatewayMemory` rejects with: it succeeds by default. */
  gatewayMemoryLimitError?: string;
  /** What `gatewayUsedMemoryBytes` reports at first: nothing by default. */
  gatewayUsedMemoryBytes?: number;
  /** What `cgroupMemoryOfPid` reports per pid: nothing by default. */
  containerMemory?: Readonly<Record<string, number>>;
  /** What `run` does: succeeds with no output by default. */
  run?: (options: RunOptions) => RunResult | Promise<RunResult>;
  /** What `download` does: nothing, and so no file, by default. */
  download?: (options: DownloadOptions) => void | Promise<void>;
  /** Whether `claude` is in the `PATH`: true by default. */
  claudeAvailable?: boolean;
  /** The MCP entries `claude` already holds. */
  claudeEntries?: readonly string[];
  /** The units that are running: none by default. */
  activeUnits?: readonly string[];
  /** What `systemd.version` gives: 256 by default, `null` for no version. */
  systemdVersion?: number | null;
  /** `WatchdogSec` in milliseconds: no watchdog by default. */
  watchdogIntervalMs?: number;
}

/** What a stop did to a fake process, in order. */
export type FakeStopStep = 'stdin' | 'SIGTERM' | 'SIGKILL';

export interface FakePlatform extends Platform {
  /** Per spawn, in order: the steps of its stop that were taken. */
  readonly stops: FakeStopStep[][];
  /** One entry per spawn, in order: what tests count to prove sharing. */
  readonly spawned: SpawnOptions[];
  /** One entry per `run`, in order. */
  readonly runs: RunOptions[];
  /** One entry per `download`, in order. */
  readonly downloads: DownloadOptions[];
  /** The bytes of each `limitGatewayMemory` that was applied, in order. */
  readonly gatewayMemoryLimits: number[];
  /** What `gatewayUsedMemoryBytes` reports in cgroup mode. Tests set it. */
  gatewayUsed: number | undefined;
  /** What `cgroupMemoryOfPid` reports, by pid. Tests set it. */
  readonly containerMemory: Record<string, number>;
  /** Number of fake processes that have not ended. */
  readonly running: number;
  /** Ports that `serve` refuses, as if another process held them. */
  readonly busyPorts: Set<number>;
  /** The options of the last `serve`, or undefined when nothing is served. */
  readonly served: ServeOptions | undefined;
  /** Sends a request through the served `fetch`, without any socket. */
  request(request: Request): Promise<Response>;
  /** Every `systemd --user` call, in order, as `daemon-reload` or `restart umcp.service`. */
  readonly systemdCalls: string[];
  /** Every `launchd` call, in order, as `bootstrap <plist>` or `bootout <label>`. */
  readonly launchdCalls: string[];
  /** Number of `WATCHDOG=1` sent so far. */
  readonly watchdogPings: number;
  /** Whether the Keychain holds the master key now. */
  keychainHasKey: boolean;
  /** Every MCP entry `claude` was asked to add, in order. */
  readonly claudeAdded: ClaudeMcpHttpEntry[];
  /** The units that are running now. */
  readonly activeUnits: Set<string>;
  /** Paths the master key was sealed into, in order. */
  readonly sealedPaths: string[];
  /** Number of timers that have neither fired nor been cancelled. */
  readonly pendingTimers: number;
  /**
   * Moves the fake clock forward and fires, in order, every timer that falls
   * due, including the ones a firing timer arms inside the window. The clock
   * never moves on its own. Resolves once the I/O that each firing set off
   * has had a turn.
   */
  advance(ms: number): Promise<void>;
}

/**
 * A few macrotasks: what a fake pipe needs to deliver what was just written,
 * and for the answer of a request-response exchange to come back. A timer
 * that fires must not be followed by the next one before that exchange ends,
 * or a ping would time out on a clock that ran ahead of the I/O.
 */
const TURNS = 8;
const turn = async () => {
  for (let i = 0; i < TURNS; i++) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
};

/** The fake provider's key: fixed, so a second Gateway on the same directory opens the same Vault. */
export const FAKE_MASTER_KEY = Uint8Array.from({ length: 32 }, (_, i) => i + 1);

interface PendingTimer {
  at: number;
  seq: number;
  callback: () => void;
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

/** What the fake writes in place of a credential: readable back, not encrypted. */
const SEALED_PREFIX = 'fake-sealed:';

export function createFakePlatform(
  programs: Record<string, FakeProgram> = {},
  settings: FakePlatformOptions = {},
): FakePlatform {
  const spawned: SpawnOptions[] = [];
  const stops: FakeStopStep[][] = [];
  const runs: RunOptions[] = [];
  const downloads: DownloadOptions[] = [];
  let running = 0;
  let served: ServeOptions | undefined;
  const busyPorts = new Set<number>();
  let nextPid = 1000;
  let clock = 0;
  let nextSeq = 0;
  let watchdogPings = 0;
  const timers = new Set<PendingTimer>();
  const systemdCalls: string[] = [];
  const claudeAdded: ClaudeMcpHttpEntry[] = [];
  const claudeEntries = new Set(settings.claudeEntries);
  const activeUnits = new Set(settings.activeUnits);
  const sealedPaths: string[] = [];
  const launchdCalls: string[] = [];
  const gatewayMemoryLimits: number[] = [];
  const containerMemory: Record<string, number> = {
    ...settings.containerMemory,
  };

  const platform: FakePlatform = {
    os: settings.os ?? 'linux',
    isolation: settings.isolation ?? 'process-group',
    limitGatewayMemory(bytes) {
      if (platform.isolation !== 'cgroup') return Promise.resolve();
      if (settings.gatewayMemoryLimitError !== undefined) {
        return Promise.reject(new Error(settings.gatewayMemoryLimitError));
      }
      gatewayMemoryLimits.push(bytes);
      return Promise.resolve();
    },
    gatewayMemoryLimits,
    gatewayUsed: settings.gatewayUsedMemoryBytes,
    gatewayUsedMemoryBytes: () =>
      Promise.resolve(
        platform.isolation === 'cgroup' ? platform.gatewayUsed : undefined,
      ),
    gatewayPssBytes: () => Promise.resolve(settings.gatewayPssBytes),
    cgroupMemoryOfPid: (pid) =>
      Promise.resolve(
        Object.hasOwn(containerMemory, pid) ? containerMemory[pid] : undefined,
      ),
    containerMemory,
    spawned,
    stops,
    runs,
    downloads,
    systemdCalls,
    claudeAdded,
    activeUnits,
    sealedPaths,
    launchdCalls,
    keychainHasKey: false,
    busyPorts,
    async run(options) {
      runs.push(options);
      return (await settings.run?.(options)) ?? { code: 0, output: '' };
    },
    async download(options) {
      downloads.push(options);
      await settings.download?.(options);
    },
    get running() {
      return running;
    },
    get served() {
      return served;
    },
    get pendingTimers() {
      return timers.size;
    },
    now: () => clock,
    masterKey: () => Promise.resolve(FAKE_MASTER_KEY.slice()),
    keychainMasterKey() {
      platform.keychainHasKey = true;
      return Promise.resolve(FAKE_MASTER_KEY.slice());
    },
    deleteKeychainMasterKey() {
      platform.keychainHasKey = false;
      return Promise.resolve();
    },
    watchdog: {
      intervalMs: settings.watchdogIntervalMs,
      notify() {
        watchdogPings += 1;
        return Promise.resolve();
      },
    },
    get watchdogPings() {
      return watchdogPings;
    },
    launchd: {
      bootstrap(plistPath) {
        launchdCalls.push(`bootstrap ${plistPath}`);
        return Promise.resolve();
      },
      bootout(label) {
        launchdCalls.push(`bootout ${label}`);
        return Promise.resolve();
      },
    },
    systemd: {
      version: () =>
        Promise.resolve(
          settings.systemdVersion === null
            ? undefined
            : (settings.systemdVersion ?? 256),
        ),
      daemonReload() {
        systemdCalls.push('daemon-reload');
        return Promise.resolve();
      },
      isActive: (unit) => Promise.resolve(activeUnits.has(unit)),
      enableNow(unit) {
        systemdCalls.push(`enable --now ${unit}`);
        activeUnits.add(unit);
        return Promise.resolve();
      },
      restart(unit) {
        systemdCalls.push(`restart ${unit}`);
        activeUnits.add(unit);
        return Promise.resolve();
      },
      disableNow(unit) {
        systemdCalls.push(`disable --now ${unit}`);
        activeUnits.delete(unit);
        return Promise.resolve();
      },
      enableLinger() {
        systemdCalls.push('enable-linger');
        return Promise.resolve();
      },
    },
    claude: {
      available: () => Promise.resolve(settings.claudeAvailable ?? true),
      hasMcpEntry: (name) => Promise.resolve(claudeEntries.has(name)),
      addHttpMcpEntry(entry) {
        claudeAdded.push(entry);
        claudeEntries.add(entry.name);
        return Promise.resolve();
      },
    },
    async sealMasterKey(key, path) {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(
        path,
        `${SEALED_PREFIX}${Buffer.from(key).toString('base64')}\n`,
        { mode: 0o600 },
      );
      sealedPaths.push(path);
    },
    async unsealMasterKey(path) {
      const text = await readFile(path, 'utf8');
      if (!text.startsWith(SEALED_PREFIX)) {
        throw new Error(`${path} was not sealed by the fake`);
      }
      return new Uint8Array(
        Buffer.from(text.slice(SEALED_PREFIX.length).trim(), 'base64'),
      );
    },
    setTimer(callback, delayMs): Timer {
      const timer = { at: clock + delayMs, seq: nextSeq++, callback };
      timers.add(timer);
      return { cancel: () => void timers.delete(timer) };
    },
    async advance(ms) {
      const target = clock + ms;
      for (;;) {
        let next: PendingTimer | undefined;
        for (const timer of timers) {
          if (timer.at > target) continue;
          if (
            next === undefined ||
            timer.at < next.at ||
            (timer.at === next.at && timer.seq < next.seq)
          ) {
            next = timer;
          }
        }
        if (next === undefined) break;
        timers.delete(next);
        clock = Math.max(clock, next.at);
        next.callback();
        await turn();
      }
      clock = target;
      await turn();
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
      const steps: FakeStopStep[] = [];
      stops.push(steps);
      let memory = 0;
      let hearsStdinClose = true;
      let hearsSigterm = true;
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
          setMemory: (bytes) => {
            memory = bytes;
          },
          ignoreStdinClose: () => {
            hearsStdinClose = false;
          },
          ignoreSigterm: () => {
            hearsSigterm = false;
          },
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
        closeStdin() {
          if (ended) return;
          steps.push('stdin');
          // A server that reads its stdin to the end leaves with it.
          if (hearsStdinClose) end({ code: 0, signal: null });
        },
        kill(signal = 'SIGTERM') {
          if (ended) return;
          steps.push(signal);
          if (signal === 'SIGKILL' || hearsSigterm) {
            end({ code: null, signal });
          }
        },
        release: () => exited.then(() => undefined),
        memoryBytes: () =>
          Promise.resolve(
            ended ||
              options.group === undefined ||
              platform.isolation !== 'cgroup'
              ? undefined
              : memory,
          ),
      };
    },
  };
  return platform;
}
