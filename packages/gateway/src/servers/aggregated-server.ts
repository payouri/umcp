import type {
  CallToolResult,
  InputRequiredResult,
  Tool,
} from '@modelcontextprotocol/client';
import type { ServerState, Snapshot } from '@umcp/contracts';
import type { Platform, Timer } from '@umcp/platform';
import type { ServerSpec } from '../config/parse.ts';
import {
  type ContainerNames,
  createContainerNames,
} from '../launch/containers.ts';
import {
  InstallError,
  type ManagedRuntimes,
  type Prepared,
} from '../launch/managed.ts';
import { dockerRunArgs, parseImage, planLaunch } from '../launch/plan.ts';
import { type Preflight, UnlaunchableError } from '../launch/preflight.ts';
import type { Logger } from '../log/logger.ts';
import type { Masker } from '../log/masker.ts';
import {
  missingSecrets,
  plaintextValues,
  resolveEnv,
  type SecretLookup,
} from '../secrets/env.ts';
import {
  emptyModuleVariables,
  type Launcher,
  resolveCommand,
  withManagedPath,
} from './launch.ts';
import {
  CallCancelledError,
  type CallOptions,
  type CrashInfo,
  type Handshake,
  type LaunchSpec,
  type RunningServer,
  ServerCallError,
  ServerStartError,
  startRunningServer,
} from './running-server.ts';
import type { RuntimeErrorLog } from './runtime-errors.ts';
import type { SnapshotStore } from './snapshot-store.ts';

/** The fifth crash in a row puts the server in failure. */
export const MAX_CONSECUTIVE_CRASHES = 5;
/** An instance that ran this long has earned a clean slate. */
export const STABLE_RUN_MS = 5 * 60_000;
const BACKOFF_STEP_MS = 1000;
const BACKOFF_CAP_MS = 30_000;
/** The first revision whose servers answer `server/discover`. */
const FIRST_MODERN_REVISION = '2026-07-28';

const isLegacy = (revision: string | undefined) =>
  revision !== undefined && revision !== '' && revision < FIRST_MODERN_REVISION;

/**
 * How long a call waits before the launch that follows crash number
 * `crashes`: none after the first, then 1 s, 2, 4, 8, capped at 30 s.
 */
export function backoffMs(crashes: number): number {
  if (crashes <= 1) return 0;
  return Math.min(BACKOFF_STEP_MS * 2 ** (crashes - 2), BACKOFF_CAP_MS);
}

/** The states a lazy server can be in by itself: the others come from the Config. */
export type SupervisedState = Extract<
  ServerState,
  | 'sleeping'
  | 'starting'
  | 'running'
  | 'stopping'
  | 'crashed'
  | 'failed'
  | 'config_missing'
>;

/** The last instance that ended on its own. */
export interface LastCrash {
  /** Wall-clock milliseconds. */
  at: number;
  cause: CrashInfo['cause'];
  code: number | null;
  signal: string | null;
  /** Freed by the next successful start. */
  stderrTail: string[];
  afterProbe?: CrashInfo['afterProbe'];
}

/** A call that waits for, or runs on, a server. */
export interface CallInFlight {
  id: number;
  /** The Jeton of the Session that made it. */
  token: string | undefined;
  /** The tool as the aggregated server names it. */
  tool: string;
  /** Platform clock. */
  startedAt: number;
  /** The container this instance runs in, when the Gateway named it. */
  container?: string;
}

/**
 * An aggregated server as the Sessions see it: its tools come from the
 * Snapshot, and the process behind it only exists while it is used.
 */
export interface AggregatedServer {
  readonly name: string;
  /** From the Snapshot: empty until the server has been discovered. */
  readonly tools: readonly Tool[];
  /** Whether the entry lists this tool, under the server's name, in `confirmTools`. */
  needsConfirmation(tool: string): boolean;
  /** From the Snapshot: what the server said of itself, if anything. */
  readonly instructions: string | undefined;
  /** Whether a Snapshot exists, read from disk or written by a start. */
  readonly hasSnapshot: boolean;
  /** The cause of the last failed Discovery, until a start succeeds. */
  readonly discoveryError: string | undefined;
  /** Whether a process is running for it. */
  readonly running: boolean;
  /** Spec section 9.7. */
  readonly state: SupervisedState;
  /** Wall-clock milliseconds at which `state` was entered. */
  readonly since: number;
  /** Consecutive crashes: back to zero after 5 minutes of life or a normal stop. */
  readonly crashes: number;
  readonly lastCrash: LastCrash | undefined;
  /** Why the server is `failed`. */
  readonly failure: string | undefined;
  /**
   * What its `env` lacks: the Secrets it references that are absent or empty,
   * and the variables of its Module that it declares empty. It is not launched
   * while any is.
   */
  readonly missing: readonly string[];
  readonly pid: number | undefined;
  /** What the running instance holds in memory, when it can be measured. */
  memoryBytes(): Promise<number | undefined>;
  /**
   * Whether `memoryBytes` reads the cgroup of a docker container: page cache
   * included, so it differs from the PSS of the other servers. Read from the
   * running instance, as it was launched.
   */
  readonly memoryIsContainer: boolean;
  /** Calls that are waiting for, or running on, the server. */
  readonly inFlight: number;
  /** The same calls, one by one. */
  readonly calls: readonly CallInFlight[];
  /** Wall-clock milliseconds of the last write of the Snapshot, when there is one. */
  readonly snapshotAt: number | undefined;
  /** The protocol revision the Snapshot recorded. */
  readonly protocol: string | undefined;
  /**
   * Launches the server, refreshes the Snapshot, and lets the server sleep
   * again unless a call is using it. Never rejects: a failure is kept in
   * `discoveryError`.
   */
  discover(): Promise<void>;
  /** Starts the server if it sleeps, then relays the call. */
  call(
    tool: string,
    args: Record<string, unknown> | undefined,
    options?: CallOptions,
  ): Promise<CallToolResult | InputRequiredResult>;
  /**
   * Applies the options of the Gateway of a changed entry: the delays and
   * `confirmTools` reach the next calls and starts, `memoryMax` the next
   * start. Nothing restarts.
   */
  setOptions(options: ServerSpec): void;
  /**
   * "Relancer", a changed entry or a replaced Secret: clears the failure and
   * the crash count, and sends the running instance to `stopping`. It keeps
   * the calls it has, each bounded by its call timeout, while the next call
   * starts a new instance. Resolves once the old instance is gone. A start
   * in progress begins again with the env as it is now.
   */
  restart(): Promise<void>;
  /**
   * Swaps in the `env` the Config now holds, for when the file was rewritten
   * under a running Gateway. Nothing restarts: the next launch reads it.
   */
  useEnv(next: ServerSpec['env']): void;
  /**
   * Launches the server and keeps it up whatever `idleTimeout` says, until
   * `stopAll`. Resolves once it is running or has failed to start, and never
   * rejects. A server that is in failure or lacks a Secret is not launched.
   */
  prewarm(): Promise<void>;
  /**
   * Ends a prewarm and stops the instance, gracefully: the calls in flight get
   * `drainMs` to end, then the stop sequence runs. Unlike `stop`, the server
   * takes calls again afterwards, with its own `idleTimeout` back. Resolves
   * once the instance's processes are gone.
   */
  stopAll(drainMs?: number): Promise<void>;
  /**
   * Stops the server for good. New calls are refused and the calls in flight
   * get `drainMs` to end (no cap when left out) before the process is stopped.
   */
  stop(drainMs?: number): Promise<void>;
}

export interface AggregatedServerDeps {
  spec: ServerSpec;
  /** The Vault, read at launch. Without it no Secret is known. */
  secrets?: SecretLookup;
  platform: Platform;
  log: Logger;
  masker: Masker;
  /** What every server gets before its own `env` (spec section 8.5). */
  env: Readonly<Record<string, string>>;
  /** What `"command": "umcp"` runs. Without it, `umcp` is launched as written. */
  self?: Launcher;
  /**
   * Names and labels the containers of `docker run` entries (spec section
   * 8.8). The Gateway passes the one it shares between its servers; without
   * it, the server names its own.
   */
  containers?: ContainerNames;
  /**
   * Installs the packages and runtimes an entry needs before it starts, and
   * says what to spawn (spec section 8.4). Without it, every entry is
   * launched as written.
   */
  managed?: ManagedRuntimes;
  /**
   * What the host must provide before a command is spawned. An
   * `UnlaunchableError` from it fails the server at once, with no retry.
   * Without it, every entry is launched as written.
   */
  preflight?: Preflight;
  store: SnapshotStore;
  /** Where the `notifications/message` of level `error` or worse are kept. */
  errors?: RuntimeErrorLog;
  /** The Snapshot changed: the tool table is stale. */
  onChange(): void;
}

/** Whether the Gateway installs something for this command: npx, uvx or node. */
const usesManaged = (run: { command: string; args: readonly string[] }) => {
  const kind = planLaunch(run.command, run.args).kind;
  return (
    kind === 'npm' || kind === 'pypi' || kind === 'node' || kind === 'wrapper'
  );
};

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

/** An instance, and the calls it still holds. */
interface Live {
  server: RunningServer;
  calls: number;
  /** Platform clock. */
  startedAt: number;
  /** The container this instance runs in, when the Gateway named it. */
  container?: string;
}

export async function createAggregatedServer(
  deps: AggregatedServerDeps,
): Promise<AggregatedServer> {
  const { platform, log, store } = deps;
  const containers = deps.containers ?? createContainerNames('local');
  // A copy the running instance shares: `setOptions` reaches its next calls.
  const spec: ServerSpec = { ...deps.spec };
  const lookup: SecretLookup = (name) => deps.secrets?.(name);
  const missingNow = () => [
    ...missingSecrets(spec.env, lookup),
    ...emptyModuleVariables(spec),
  ];
  let snapshot = await store.read(spec.name);
  let snapshotAt =
    snapshot === undefined ? undefined : await store.modifiedAt?.(spec.name);
  let discoveryError: string | undefined;
  /** The instance that takes new calls. */
  let current: Live | undefined;
  /** Instances that were replaced and finish their calls. */
  const draining = new Set<Live>();
  let starting: Promise<Live> | undefined;
  /** Bumped by `restart`: a start that began before it is out of date. */
  let restarts = 0;
  // Kept in memory only (spec section 9.6). The Snapshot of a legacy server
  // lets a start skip `server/discover`, until something asks for a new probe.
  let probesAsked = 0;
  let probesDone = 0;
  /**
   * `initialize` sent without a probe was refused: the probe gets all the time.
   * It stays set while the starts end in `2026-07-28`, or a slow server of that
   * revision would fail every other start.
   */
  let initializeRefused = false;
  const nextHandshake = (): Handshake => {
    if (initializeRefused) return 'full-probe';
    return probesAsked === probesDone && isLegacy(snapshot?.protocolVersion)
      ? 'initialize'
      : 'probe';
  };
  let inFlight = 0;
  const calls = new Set<CallInFlight>();
  let nextCallId = 0;
  let usedByCall = false;
  let stopped = false;
  let idleTimer: Timer | undefined;
  /** Set by `prewarm`: no idle delay until `stopAll`. */
  let pinned = false;

  let consecutive = 0;
  /** Platform clock: no launch before it. Set while the server is `crashed`. */
  let retryAt: number | undefined;
  let failure: string | undefined;
  let lastCrash: LastCrash | undefined;
  let lastState: SupervisedState = 'sleeping';
  let since = Date.now();
  const waiters = new Set<{ ready: () => boolean; done: () => void }>();

  const stateNow = (): SupervisedState => {
    if (failure !== undefined) return 'failed';
    if (current !== undefined) return 'running';
    if (starting !== undefined) return 'starting';
    if (draining.size > 0) return 'stopping';
    if (missingNow().length > 0) return 'config_missing';
    if (retryAt !== undefined) return 'crashed';
    return 'sleeping';
  };
  /** Called after each change: the time of a transition is read from here. */
  const mark = () => {
    const next = stateNow();
    if (next === lastState) return;
    lastState = next;
    since = Date.now();
  };
  /** Wakes whoever waits for a condition that now holds. */
  const settleWaiters = () => {
    for (const waiter of waiters) if (waiter.ready()) waiter.done();
  };
  const noCallLeft = () => inFlight === 0 && draining.size === 0;
  const nothingDraining = () => draining.size === 0;
  const until = (ready: () => boolean): Promise<void> =>
    ready()
      ? Promise.resolve()
      : new Promise((resolve) => {
          const waiter = {
            ready,
            done: () => {
              waiters.delete(waiter);
              resolve();
            },
          };
          waiters.add(waiter);
        });

  const disarm = () => {
    idleTimer?.cancel();
    idleTimer = undefined;
  };
  // The delay runs from the end of the last call. Ping and Discovery never arm it.
  const arm = () => {
    disarm();
    if (pinned || spec.idleTimeoutMs === 'never') return;
    idleTimer = platform.setTimer(() => {
      idleTimer = undefined;
      void sleep('idle');
    }, spec.idleTimeoutMs);
  };

  async function publish(next: Snapshot) {
    snapshotAt = Date.now();
    if (
      snapshot !== undefined &&
      JSON.stringify(snapshot) === JSON.stringify(next)
    ) {
      return;
    }
    snapshot = next;
    try {
      await store.write(spec.name, next);
    } catch (error) {
      log.warn('snapshot.unwritable', {
        server: spec.name,
        message: messageOf(error),
      });
    }
    log.info('snapshot.written', {
      server: spec.name,
      tools: next.tools.length,
    });
    deps.onChange();
  }

  /** Crashes in a row, the instance that ran long enough having wiped the slate. */
  const crashesNow = () =>
    current !== undefined && platform.now() - current.startedAt >= STABLE_RUN_MS
      ? 0
      : consecutive;

  const describe = (crash: CrashInfo) => {
    if (crash.cause === 'hang') return 'it stopped answering pings';
    if (crash.cause === 'start') return `it failed to start: ${crash.message}`;
    return crash.signal !== null
      ? `it was ended by ${crash.signal}`
      : `it exited with code ${crash.code}`;
  };

  /** Counts a crash, and picks the backoff or the failure that follows. */
  function registerCrash(crash: CrashInfo, streak: number, error?: unknown) {
    consecutive = streak + 1;
    lastCrash = {
      at: Date.now(),
      cause: crash.cause,
      code: crash.code,
      signal: crash.signal,
      stderrTail: crash.stderrTail,
      ...(crash.afterProbe !== undefined && { afterProbe: crash.afterProbe }),
    };
    if (error instanceof UnlaunchableError) {
      // Retrying cannot help: the cause is outside the server.
      failure = crash.message;
      retryAt = undefined;
      log.error('server.failed', { server: spec.name, cause: crash.cause });
    } else if (consecutive >= MAX_CONSECUTIVE_CRASHES) {
      failure = `${consecutive} crashes in a row, the last one because ${describe(crash)}`;
      retryAt = undefined;
      log.error('server.failed', {
        server: spec.name,
        crashes: consecutive,
        cause: crash.cause,
        code: crash.code,
        signal: crash.signal,
        stderrTail: crash.stderrTail,
      });
    } else {
      retryAt = platform.now() + backoffMs(consecutive);
    }
    mark();
  }

  /** A normal stop, or a restart, leaves no crash to count. */
  function forgetCrashes() {
    consecutive = 0;
    retryAt = undefined;
  }

  /** Drops the instance, and with it the client, the transport and the buffers. */
  async function sleep(reason: string) {
    disarm();
    const live = current;
    current = undefined;
    usedByCall = false;
    if (live === undefined) return;
    forgetCrashes();
    mark();
    log.info('server.stopped', { server: spec.name, reason });
    await live.server.stop().catch(() => {});
  }

  function onCrash(live: Live, crash: CrashInfo) {
    if (live !== current) {
      // A replaced instance died while it finished its calls: not a crash of
      // the server, which has already moved on.
      draining.delete(live);
      mark();
      settleWaiters();
      return;
    }
    const streak = crashesNow();
    disarm();
    current = undefined;
    usedByCall = false;
    log.warn('server.crashed', {
      server: spec.name,
      cause: crash.cause,
      code: crash.code,
      signal: crash.signal,
      crashes: streak + 1,
    });
    registerCrash(crash, streak);
  }

  const missingError = (missing: readonly string[]) =>
    new ServerCallError(
      'config_missing',
      `server ${spec.name} cannot start: the Secret or variable ${missing.join(', ')} is absent or empty. Set it in the Gateway UI`,
    );

  /** The only place a reference becomes a value, and the last moment to refuse. */
  function resolveLaunch() {
    const missing = missingNow();
    if (missing.length > 0) throw missingError(missing);
    const resolved = resolveEnv(spec.env, lookup);
    if (!resolved.ok) throw missingError(resolved.missing);
    // A secret written in the Config is not in the Vault, and its server prints it all the same.
    deps.masker.learn(plaintextValues(spec.name, spec.env));
    const resolvedCommand = resolveCommand(
      spec,
      { ...deps.env, ...resolved.env },
      deps.self,
    );
    // `docker run` gets `-i`, `--rm`, a name of its own and the Gateway's
    // label (spec section 8.8). Each launch takes a new name: a replacement
    // does not collide with an instance that still drains.
    const dockerPlan = planLaunch(
      resolvedCommand.command,
      resolvedCommand.args,
    );
    const container =
      dockerPlan.kind === 'docker' ? containers.next(spec.name) : undefined;
    const command =
      dockerPlan.kind === 'docker' && container !== undefined
        ? {
            ...resolvedCommand,
            args: dockerRunArgs(dockerPlan, container, spec.memoryMax),
          }
        : resolvedCommand;
    const launchingWith = (run: { command: string; args: string[] }) => {
      const launching: LaunchSpec = {
        ...spec,
        ...run,
        ...(container !== undefined && { container: container.name }),
        env: resolved.env,
        // Read on each call: `setOptions` reaches the running instance.
        get callTimeoutMs() {
          return spec.callTimeoutMs;
        },
      };
      return launching;
    };
    return {
      command,
      docker:
        dockerPlan.kind === 'docker' && container !== undefined
          ? { plan: dockerPlan, container }
          : undefined,
      launchingWith,
    };
  }

  /**
   * What to spawn. A launcher that needs nothing from the managed runtimes
   * comes back at once, not in a promise. A `docker run` is completed from its
   * plan, with the digest its tag is pinned to (spec section 8.8).
   */
  function prepareLaunch(
    plan: ReturnType<typeof resolveLaunch>,
  ): Prepared | Promise<Prepared> {
    const { command, docker } = plan;
    const managed = deps.managed;
    if (managed === undefined) return { ...command, pathPrefix: [] };
    if (docker !== undefined) {
      // An image pinned by digest starts at once.
      if (parseImage(docker.plan.image).digest !== undefined) {
        return { ...command, pathPrefix: [] };
      }
      return managed.pinImage(docker.plan.image).then((image) => ({
        command: command.command,
        args: dockerRunArgs(
          docker.plan,
          docker.container,
          spec.memoryMax,
          image,
        ),
        pathPrefix: [],
      }));
    }
    return usesManaged(command)
      ? managed.prepare(command.command, command.args)
      : { ...command, pathPrefix: [] };
  }

  function launch(): Promise<Live> {
    if (current !== undefined) return Promise.resolve(current);
    let first: ReturnType<typeof resolveLaunch>;
    try {
      first = resolveLaunch();
    } catch (error) {
      return Promise.reject(error);
    }
    starting ??= (async () => {
      try {
        let plan = first;
        for (;;) {
          const generation = restarts;
          let live: Live | undefined;
          let early: CrashInfo | undefined;
          let running: RunningServer;
          const handshake = nextHandshake();
          const asked = probesAsked;
          try {
            // No check to make leaves no await, like a launcher with no
            // managed runtime below.
            const check = deps.preflight?.(plan.command);
            if (check !== undefined) await check;
            // Installing what the entry needs is part of the start: a failure
            // there is a failure to start (spec section 8.7). A launcher that
            // needs no managed runtime starts at once, with no await in between.
            const preparing = prepareLaunch(plan);
            const prepared =
              preparing instanceof Promise ? await preparing : preparing;
            running = await startRunningServer(
              plan.launchingWith(prepared),
              platform,
              log,
              withManagedPath(deps.env, prepared.pathPrefix),
              {
                mask: deps.masker.mask,
                onToolsChanged: (next) => void publish(next),
                onServerMessage: (message) => deps.errors?.record(message),
                onExit: (crash) => {
                  if (live === undefined) early = crash;
                  else onCrash(live, crash);
                },
              },
              {
                handshake,
                // A new plan: a docker entry takes another container name.
                relaunch: async () => {
                  // Nothing more is launched for a start that is out of date.
                  if (stopped || generation !== restarts) {
                    throw new Error('the start was given up');
                  }
                  const again = resolveLaunch();
                  return again.launchingWith(await prepareLaunch(again));
                },
              },
            );
          } catch (error) {
            // A restart asked for during the start wants the env as it is now,
            // and the failure belongs to the env it replaced.
            if (generation !== restarts && !stopped) {
              plan = resolveLaunch();
              continue;
            }
            initializeRefused =
              error instanceof ServerStartError && error.initializeRefused;
            registerCrash(
              error instanceof ServerStartError
                ? error.crash
                : {
                    cause: 'start',
                    code: null,
                    signal: null,
                    message: deps.masker.mask(messageOf(error)),
                    stderrTail:
                      error instanceof InstallError
                        ? error.output.map(deps.masker.mask)
                        : [],
                  },
              crashesNow(),
              error,
            );
            throw error;
          }
          if (stopped) {
            await running.stop().catch(() => {});
            throw new Error('the Gateway is stopping');
          }
          if (generation !== restarts) {
            // Started with the Secrets or the entry a restart replaced.
            log.info('server.stopped', {
              server: spec.name,
              reason: 'restart',
            });
            await running.stop().catch(() => {});
            plan = resolveLaunch();
            continue;
          }
          const started = running.snapshot();
          if (handshake !== 'initialize') probesDone = asked;
          else if (
            JSON.stringify(started.serverVersion) !==
            JSON.stringify(snapshot?.serverVersion)
          ) {
            // Updated outside the Gateway: it may speak a newer revision.
            probesAsked += 1;
          }
          if (isLegacy(started.protocolVersion)) initializeRefused = false;
          live = {
            server: running,
            calls: 0,
            startedAt: platform.now(),
            ...(running.container !== undefined && {
              container: running.container,
            }),
          };
          current = live;
          retryAt = undefined;
          discoveryError = undefined;
          // The tail of the last crash was kept until a start succeeds.
          if (lastCrash !== undefined) lastCrash.stderrTail = [];
          starting = undefined;
          mark();
          if (early !== undefined) onCrash(live, early);
          await publish(running.snapshot());
          return live;
        }
      } finally {
        starting = undefined;
        mark();
      }
    })();
    mark();
    return starting;
  }

  const failedError = () =>
    new ServerCallError(
      'server_failed',
      `server ${spec.name} is in failure: ${failure}. Restart it from the Gateway UI`,
    );
  const stoppingError = () =>
    new ServerCallError(
      'server_failed',
      `server ${spec.name} is not available: the Gateway is stopping`,
    );

  /** Waits `ms` on the platform's clock, unless the call is cancelled first. */
  function delay(ms: number, signal: AbortSignal | undefined): Promise<void> {
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        timer.cancel();
        reject(new CallCancelledError(spec.name));
      };
      const timer = platform.setTimer(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      if (signal?.aborted) onAbort();
      else signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /**
   * The instance that takes a call: waits out a backoff, then starts one if
   * the server sleeps. A server in failure refuses at once.
   */
  async function acquire(signal?: AbortSignal): Promise<Live> {
    for (;;) {
      if (stopped) throw stoppingError();
      if (failure !== undefined) throw failedError();
      if (current !== undefined) return current;
      const missing = missingNow();
      if (missing.length > 0) throw missingError(missing);
      const wait = retryAt === undefined ? 0 : retryAt - platform.now();
      if (wait > 0) {
        await delay(wait, signal);
        continue;
      }
      return await launch();
    }
  }

  /** Starts the server for no call: a failure is kept in `discoveryError`. */
  async function acquireOrRecord(event: string): Promise<boolean> {
    try {
      await acquire();
      return true;
    } catch (error) {
      discoveryError = messageOf(error);
      log.warn(event, { server: spec.name, message: discoveryError });
      return false;
    }
  }

  /** Gives the calls in flight `drainMs` to end, then stops every instance. */
  async function drain(drainMs: number | undefined, reason: string) {
    disarm();
    if (inFlight > 0 || draining.size > 0) {
      let cap: Timer | undefined;
      const capped =
        drainMs === undefined
          ? new Promise<never>(() => {})
          : new Promise<void>((resolve) => {
              cap = platform.setTimer(resolve, drainMs);
            });
      await Promise.race([until(noCallLeft), capped]);
      cap?.cancel();
    }
    await starting?.catch(() => {});
    for (const live of draining) {
      draining.delete(live);
      await live.server.stop().catch(() => {});
    }
    await sleep(reason);
    mark();
  }

  mark();

  return {
    name: spec.name,
    needsConfirmation: (tool) => spec.confirmTools?.includes(tool) ?? false,
    get tools() {
      return snapshot?.tools ?? [];
    },
    get instructions() {
      return snapshot?.instructions;
    },
    get hasSnapshot() {
      return snapshot !== undefined;
    },
    get discoveryError() {
      return discoveryError;
    },
    get running() {
      return current !== undefined;
    },
    get state() {
      return stateNow();
    },
    get since() {
      return since;
    },
    get crashes() {
      return crashesNow();
    },
    get lastCrash() {
      return lastCrash;
    },
    get failure() {
      return failure;
    },
    get missing() {
      return missingNow();
    },
    get pid() {
      return current?.server.pid;
    },
    memoryBytes: () => {
      if (current === undefined) return Promise.resolve(undefined);
      return current.server.memoryBytes();
    },
    get memoryIsContainer() {
      return current?.container !== undefined;
    },
    get inFlight() {
      return inFlight;
    },
    get protocol() {
      return snapshot?.protocolVersion;
    },
    get calls() {
      return [...calls];
    },
    get snapshotAt() {
      return snapshotAt;
    },

    async discover() {
      // A server in failure waits for "Relancer": Discovery does not insist.
      // So does one that lacks a Secret: it is not launched, and that is no Discovery failure.
      if (failure !== undefined || missingNow().length > 0) return;
      if (!(await acquireOrRecord('discovery.failed'))) return;
      log.info('discovery.completed', {
        server: spec.name,
        tools: snapshot?.tools.length ?? 0,
      });
      if (!usedByCall && !pinned && inFlight === 0) {
        await sleep('discovered');
      }
    },

    async call(tool, args, options) {
      if (stopped) throw stoppingError();
      if (failure !== undefined) throw failedError();
      inFlight += 1;
      const waiting: CallInFlight = {
        id: nextCallId++,
        token: options?.token,
        tool,
        startedAt: platform.now(),
      };
      calls.add(waiting);
      disarm();
      try {
        let live: Live;
        try {
          live = await acquire(options?.signal);
        } catch (error) {
          if (
            error instanceof ServerCallError ||
            error instanceof CallCancelledError
          ) {
            throw error;
          }
          log.warn('server.start_failed', {
            server: spec.name,
            message: messageOf(error),
          });
          throw new ServerCallError(
            'server_failed',
            `server ${spec.name} failed to start: ${messageOf(error)}`,
          );
        }
        usedByCall = true;
        live.calls += 1;
        try {
          return await live.server.call(tool, args, options);
        } finally {
          live.calls -= 1;
          if (live.calls === 0 && draining.has(live)) {
            draining.delete(live);
            mark();
            void live.server.stop().catch(() => {});
          }
        }
      } finally {
        inFlight -= 1;
        calls.delete(waiting);
        if (inFlight === 0 && current !== undefined) arm();
        settleWaiters();
      }
    },

    setOptions(options) {
      probesAsked += 1;
      spec.startupTimeoutMs = options.startupTimeoutMs;
      spec.callTimeoutMs = options.callTimeoutMs;
      spec.idleTimeoutMs = options.idleTimeoutMs;
      if (options.memoryMax === undefined) delete spec.memoryMax;
      else spec.memoryMax = options.memoryMax;
      if (options.confirmTools === undefined) delete spec.confirmTools;
      else spec.confirmTools = options.confirmTools;
    },

    useEnv(next) {
      spec.env = next;
      mark();
    },

    async restart() {
      restarts += 1;
      probesAsked += 1;
      forgetCrashes();
      failure = undefined;
      disarm();
      usedByCall = false;
      const old = current;
      current = undefined;
      if (old === undefined) {
        mark();
        return;
      }
      if (old.calls === 0) {
        mark();
        log.info('server.stopped', { server: spec.name, reason: 'restart' });
        await old.server.stop().catch(() => {});
        return;
      }
      // Its calls go on, each bounded by its call timeout, while the next
      // call starts a new instance.
      draining.add(old);
      mark();
      log.info('server.stopping', { server: spec.name, reason: 'restart' });
      await until(nothingDraining);
    },

    async prewarm() {
      if (stopped || failure !== undefined || missingNow().length > 0) return;
      pinned = true;
      disarm();
      await acquireOrRecord('prewarm.failed');
    },

    async stopAll(drainMs) {
      pinned = false;
      await drain(drainMs, 'stop-all');
    },

    async stop(drainMs) {
      stopped = true;
      await drain(drainMs, 'stop');
    },
  };
}
