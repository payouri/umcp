import {
  type CallToolResult,
  CLIENT_CAPABILITIES_META_KEY,
  Client,
  type ClientCapabilities,
  type InputRequiredResult,
  isJSONRPCRequest,
  type JSONRPCMessage,
  LOG_LEVEL_META_KEY,
  type LoggingLevel,
  ProtocolError,
  SdkError,
  SdkErrorCode,
  type Tool,
} from '@modelcontextprotocol/client';
import type { Snapshot } from '@umcp/contracts';
import {
  memoryMaxBytes,
  SNAPSHOT_FORMAT,
  TracedDataSchema,
} from '@umcp/contracts';
import type { ExitStatus, Platform, Timer } from '@umcp/platform';
import type { ServerSpec } from '../config/parse.ts';
import { containerMemoryBytes, killContainer } from '../launch/containers.ts';
import type { Logger } from '../log/logger.ts';
import { createStderrRelay } from '../log/stderr-relay.ts';
import type { TraceContext } from '../otel/otel-export.ts';
import { GATEWAY_VERSION } from '../version.ts';
import { PlatformStdioTransport } from './stdio-transport.ts';

/** The `errorCode` values of the `tool.call` log line that a server causes. */
export type ServerErrorCode =
  | 'timeout'
  | 'server_failed'
  | 'config_missing'
  | 'crashed';

/** A call that failed because of the aggregated server, not of the caller. */
export class ServerCallError extends Error {
  constructor(
    readonly errorCode: ServerErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/**
 * A call to a tool listed in `confirmTools` that the Gateway refuses, because
 * the confirmation cannot be asked (spec section 5.6). Not the server's fault.
 */
export class ConfirmationRefusedError extends Error {
  static readonly errorCode = 'confirmation_required';
}

/** Why an instance ended without being asked to. */
export type CrashCause = 'exit' | 'hang' | 'start';

/** What the Gateway keeps of an instance that ended on its own. */
export interface CrashInfo {
  cause: CrashCause;
  /** The exit code, when the process exited by itself. */
  code: number | null;
  /** The signal that ended it, when one did. */
  signal: string | null;
  message: string;
  /** The last lines of stderr, masked, 50 at most. */
  stderrTail: string[];
  /**
   * Set when the start failed twice: what the `server/discover` probe met,
   * then why `initialize` failed on the process launched after it.
   */
  afterProbe?: { outcome: ProbeOutcome; cause: string };
}

/** Why a `server/discover` probe got no answer. */
export type ProbeOutcome = 'silence' | 'exit';

/**
 * How a start learns the revision of the server. `probe` sends
 * `server/discover` under a short deadline, `full-probe` gives it the whole
 * startup deadline, and `initialize` skips it.
 */
export type Handshake = 'probe' | 'full-probe' | 'initialize';

/** The server never got to answer: a start that counts as a crash. */
export class ServerStartError extends Error {
  constructor(
    message: string,
    readonly crash: CrashInfo,
    /** `initialize`, sent without a probe, got a JSON-RPC error. */
    readonly initializeRefused = false,
  ) {
    super(message);
  }
}

/** A call that the Session cancelled: not a fault of the server. */
export class CallCancelledError extends Error {
  constructor(server: string) {
    super(`call to server ${server} was cancelled`);
  }
}

/** A call that the server itself cancelled, naming the request the Gateway sent. */
export class ServerCancelledError extends Error {
  constructor(
    server: string,
    readonly reason: string | undefined,
  ) {
    super(`server ${server} cancelled the call${reason ? `: ${reason}` : ''}`);
  }
}

/** The progress of a call, as the server reported it. */
export interface CallProgress {
  progress: number;
  total?: number;
  message?: string;
}

export interface CallOptions {
  /** The Session's: aborted when the Session cancels the request. */
  signal?: AbortSignal;
  /** The name of the Jeton that made the call, shown with the calls in flight. */
  token?: string;
  /**
   * The Session's log level. Only a `2026-07-28` server is told: it emits
   * `notifications/message` for a request that carries one. `error` by default.
   */
  logLevel?: LoggingLevel;
  /** Sent to the server in `_meta`, when the call has a span. */
  trace?: TraceContext;
  /**
   * The `elicitation` capability of the Session, when it declares one. Only a
   * `2026-07-28` server is told, in the `_meta` of the request: it may then
   * answer `inputRequired` (spec section 5.6). Left out, the server is told
   * no client capability.
   */
  elicitation?: ClientCapabilities['elicitation'];
  /**
   * The tool is listed in `confirmTools`. Only a `2026-07-28` server can ask
   * for the confirmation: any other gets no call, and `call` rejects with a
   * `ConfirmationRefusedError`.
   */
  needsConfirmation?: boolean;
  /** The `inputResponses` of a Session's retry, sent on to a `2026-07-28` server as they came. */
  inputResponses?: Record<string, unknown>;
  /** The `requestState` of a Session's retry, echoed byte for byte. */
  requestState?: string;
  /** Every `notifications/progress` of the server, with the client's own token already removed. */
  onProgress?(progress: CallProgress): void;
  /**
   * Called every `HEARTBEAT_INTERVAL_MS` while the call waits and the server
   * answers the probe, with the last progress seen: the same value, so that
   * `progress` does not advance. Left out, no heartbeat is armed.
   */
  onHeartbeat?(last: CallProgress): void;
}

/** Claude Code cancels a call that stays silent for 5 min: spec section 5.5. */
export const HEARTBEAT_INTERVAL_MS = 60_000;
/** How long the server has to answer a probe, the supervisor's or a heartbeat's. */
const PROBE_TIMEOUT_MS = 10_000;
/** How often a running server is probed. Not a setting. */
export const PROBE_INTERVAL_MS = 30_000;
/** Two probes in a row that stay unanswered this long: the server is stuck. */
const PROBE_MISSES_BEFORE_HANG = 2;
/** How much of stderr is kept for a crash. */
export const STDERR_TAIL_LINES = 50;
/** How long the exit status of a dead server is waited for. */
const EXIT_STATUS_WAIT_MS = 4000;
/** How long `server/discover` has, or half the startup deadline if that is less. */
const DISCOVER_PROBE_TIMEOUT_MS = 10_000;
const PROBE_FAILURE: Record<ProbeOutcome, string> = {
  silence: 'did not answer server/discover',
  exit: 'exited on server/discover',
};
/** Added to the startup deadline for the SDK's own timeout, a backstop only. */
const START_BACKSTOP_MS = 1000;
/** What an unconfigured Session asks of a `2026-07-28` server. */
const DEFAULT_LOG_LEVEL: LoggingLevel = 'error';
/** Marks a `tools/call` on its way out so the transport can read its id. Never sent. */
const CALL_KEY = 'umcp/call';
const MODERN_ERA = 'modern';

function pickVersion(
  version: { name: string; version: string } | undefined,
): Snapshot['serverVersion'] {
  return version && { name: version.name, version: version.version };
}

const CLIENT_INFO = { name: 'umcp-gateway', version: GATEWAY_VERSION };

/** What a `notifications/message` level means in the Gateway's own log. */
const LOG_LEVEL_OF: Record<LoggingLevel, 'error' | 'warn' | 'info' | 'debug'> =
  {
    // A Runtime Error: the service goes on, degraded (spec section 13).
    emergency: 'warn',
    alert: 'warn',
    critical: 'warn',
    error: 'warn',
    warning: 'warn',
    notice: 'info',
    info: 'info',
    debug: 'debug',
  };

export interface RunningServer {
  readonly name: string;
  readonly pid: number | undefined;
  /** What the instance holds in memory, when the platform can measure it. */
  memoryBytes(): Promise<number | undefined>;
  /** What this instance declared at its handshake, with its tools as of now. */
  snapshot(): Snapshot;
  /** The container this instance runs in, when the Gateway named it. */
  readonly container: string | undefined;
  call(
    tool: string,
    args: Record<string, unknown> | undefined,
    options?: CallOptions,
  ): Promise<CallToolResult | InputRequiredResult>;
  stop(): Promise<void>;
}

/** The id that an outgoing `tools/call` got, and the call it belongs to. */
function readCallKey(
  message: JSONRPCMessage,
): { id: string | number; key: number; message: JSONRPCMessage } | undefined {
  if (!isJSONRPCRequest(message) || message.method !== 'tools/call') {
    return undefined;
  }
  const meta = message.params?._meta;
  const key = meta?.[CALL_KEY];
  if (typeof key !== 'number') return undefined;
  const { [CALL_KEY]: _marker, ...rest } = meta ?? {};
  return {
    id: message.id,
    key,
    message: { ...message, params: { ...message.params, _meta: rest } },
  };
}

/**
 * An entry ready to launch: its `env` has been resolved, every Secret
 * reference replaced by its value.
 */
export type LaunchSpec = Omit<ServerSpec, 'env'> & {
  env: Readonly<Record<string, string>>;
  /** The container that the command starts, when it is a `docker run` the Gateway named. */
  container?: string;
};

export interface RunningServerHooks {
  /** The server emitted `tools/list_changed`, and its list was read again. */
  onToolsChanged?(snapshot: Snapshot): void;
  /** The process ended without being asked to, or stopped answering. */
  onExit?(crash: CrashInfo): void;
  /** A `notifications/message`, whatever its level: the caller keeps the ones it cares about. */
  onServerMessage?(message: {
    level: LoggingLevel;
    logger?: string;
    data: unknown;
  }): void;
  mask?: (text: string) => string;
}

interface ConnectionDeps {
  platform: Platform;
  log: Logger;
  env: Readonly<Record<string, string>>;
  mask: (text: string) => string;
  /** Registers on the client what must be heard from the first message on. */
  wire(client: Client): void;
  onToolsChanged(client: Client, tools: Tool[]): void;
  tapOutgoing: (message: JSONRPCMessage) => JSONRPCMessage;
}

/** One process that answered its handshake and listed its tools. */
interface Connection {
  spec: LaunchSpec;
  client: Client;
  transport: PlatformStdioTransport;
  tools: Tool[];
  stderr: ReturnType<typeof createStderrRelay>;
  stderrTail: string[];
  /** How the process ended, or undefined when it never ran or lingers. */
  exitOf(): Promise<ExitStatus | undefined>;
}

/** An attempt to connect that failed, its process already stopped. */
class AttemptError extends Error {
  constructor(
    readonly crash: CrashInfo,
    readonly probe: ProbeOutcome | undefined,
    readonly initializeRefused: boolean,
  ) {
    super(crash.message);
  }
}

/** Launches one process and connects a new SDK client to it, once. */
async function connectOnce(
  spec: LaunchSpec,
  handshake: Handshake,
  deadlineMs: number,
  { platform, log, env, mask, ...hooks }: ConnectionDeps,
): Promise<Connection> {
  // `auto` probes with `server/discover` and falls back to `initialize`.
  const client: Client = new Client(CLIENT_INFO, {
    capabilities: {},
    versionNegotiation: { mode: 'auto' },
    listChanged: {
      tools: {
        debounceMs: 0,
        onChanged: (error, items) => {
          if (error !== null) {
            log.warn('server.error', {
              server: spec.name,
              message: error.message,
            });
            return;
          }
          if (items !== null) hooks.onToolsChanged(client, items);
        },
      },
    },
  });

  // What the entry's own env holds can show up on stderr: it never leaves
  // the Gateway unmasked.
  const stderrTail: string[] = [];
  const stderr = createStderrRelay({
    server: spec.name,
    log,
    platform,
    mask,
  });

  /** Whether the probe got its answer, or there is no probe. */
  let answered = handshake === 'initialize';
  let silent = false;
  let probeDeadline: Timer | undefined;

  const { container } = spec;
  const transport = new PlatformStdioTransport(platform, {
    command: spec.command,
    args: spec.args,
    env: { ...env, ...spec.env },
    group: { name: spec.name, memoryMaxBytes: memoryMaxBytes(spec.memoryMax) },
    ...(container !== undefined && {
      killContainer: () =>
        killContainer(platform, { ...env, ...spec.env }, log, container),
    }),
    onStderrLine(line) {
      stderrTail.push(mask(line));
      if (stderrTail.length > STDERR_TAIL_LINES) stderrTail.shift();
      stderr.line(line);
    },
    onResponse() {
      if (silent) return;
      answered = true;
      probeDeadline?.cancel();
    },
    tapOutgoing: hooks.tapOutgoing,
  });

  async function exitOf(): Promise<ExitStatus | undefined> {
    const exited = transport.exitStatus;
    if (exited === undefined) return undefined;
    let timer: Timer | undefined;
    const late = new Promise<undefined>((resolve) => {
      timer = platform.setTimer(() => resolve(undefined), EXIT_STATUS_WAIT_MS);
    });
    try {
      return await Promise.race([exited, late]);
    } finally {
      timer?.cancel();
    }
  }

  hooks.wire(client);

  // The deadline of the attempt, on the platform's clock. The SDK's own
  // timeouts only back it up.
  let startTimedOut = false;
  const startDeadline = platform.setTimer(() => {
    startTimedOut = true;
    void transport.close().catch(() => {});
  }, deadlineMs);
  if (handshake === 'probe') {
    probeDeadline = platform.setTimer(
      () => {
        silent = true;
        void transport.close().catch(() => {});
      },
      Math.min(DISCOVER_PROBE_TIMEOUT_MS, spec.startupTimeoutMs / 2),
    );
  }
  const backstop = deadlineMs + START_BACKSTOP_MS;
  let connected = false;
  try {
    await client.connect(transport, {
      timeout: backstop,
      ...(handshake === 'initialize' && { prior: { kind: 'legacy' } }),
    });
    connected = true;
    const { tools } = await client.listTools(undefined, { timeout: backstop });
    return { spec, client, transport, tools, stderr, stderrTail, exitOf };
  } catch (error) {
    await client.close().catch(() => {});
    await transport.close().catch(() => {});
    stderr.close();
    const status = await exitOf();
    const reason = startTimedOut
      ? `did not answer within ${spec.startupTimeoutMs} ms`
      : error instanceof Error
        ? error.message
        : String(error);
    const message =
      status === undefined
        ? reason
        : `${reason} (${status.signal ?? `exit code ${status.code}`})`;
    let probe: ProbeOutcome | undefined;
    if (!answered && !startTimedOut) {
      if (silent) probe = 'silence';
      else if (transport.endedByItself) probe = 'exit';
    }
    throw new AttemptError(
      {
        cause: 'start',
        code: status?.code ?? null,
        signal: status?.signal ?? null,
        message,
        stderrTail: [...stderrTail],
      },
      probe,
      handshake === 'initialize' &&
        !connected &&
        error instanceof ProtocolError,
    );
  } finally {
    startDeadline.cancel();
    probeDeadline?.cancel();
  }
}

export interface StartOptions {
  /** `probe` when left out. */
  handshake?: Handshake;
  /**
   * The same entry, ready for a second process: a new container name. Without
   * it, a probe that gets no answer fails the start.
   */
  relaunch?: () => Promise<LaunchSpec>;
}

/**
 * A process that stays silent on `server/discover`, or ends on it, is replaced
 * by a new one that is sent `initialize` first: some SDKs do not survive the
 * probe (spec section 5.2). `startupTimeout` covers both.
 */
async function connectWithRelaunch(
  spec: LaunchSpec,
  { handshake = 'probe', relaunch }: StartOptions,
  deps: ConnectionDeps,
): Promise<Connection> {
  const { platform, log } = deps;
  const startedAt = platform.now();
  let first: AttemptError;
  try {
    return await connectOnce(spec, handshake, spec.startupTimeoutMs, deps);
  } catch (error) {
    if (!(error instanceof AttemptError)) throw error;
    first = error;
  }
  const { probe } = first;
  if (probe === undefined || relaunch === undefined) {
    throw new ServerStartError(
      first.message,
      first.crash,
      first.initializeRefused,
    );
  }
  const next = await relaunch();
  log.info('server.relaunched', { server: spec.name, reason: probe });
  try {
    return await connectOnce(
      next,
      'initialize',
      spec.startupTimeoutMs - (platform.now() - startedAt),
      deps,
    );
  } catch (error) {
    if (!(error instanceof AttemptError)) throw error;
    const message = `${PROBE_FAILURE[probe]}, then failed on initialize: ${error.message}`;
    throw new ServerStartError(
      message,
      {
        ...error.crash,
        message,
        afterProbe: { outcome: probe, cause: error.message },
      },
      error.initializeRefused,
    );
  }
}

/**
 * Launches one entry and keeps the single SDK client that every Session shares.
 * Concurrent calls go through it without a lock or a queue: the client assigns
 * its own request ids.
 */
export async function startRunningServer(
  spec: LaunchSpec,
  platform: Platform,
  log: Logger,
  env: Readonly<Record<string, string>>,
  hooks: RunningServerHooks = {},
  options: StartOptions = {},
): Promise<RunningServer> {
  let tools: Tool[] = [];
  const snapshot = (): Snapshot => ({
    format: SNAPSHOT_FORMAT,
    tools,
    instructions: client.getInstructions(),
    serverVersion: pickVersion(client.getServerVersion()),
    protocolVersion: client.getNegotiatedProtocolVersion() ?? '',
  });

  /** The calls in flight, by the key the Gateway gave them. */
  const cancelServerCall = new Map<number, (reason?: string) => void>();
  /** The id the client gave each of those calls. */
  const callOfClientId = new Map<string | number, number>();
  let nextCallKey = 0;

  /** The client of the process that was kept: set once it is ready. */
  let ready: Client | undefined;
  let stopping = false;
  let crashed = false;
  let probeTimer: Timer | undefined;

  const connection = await connectWithRelaunch(spec, options, {
    platform,
    log,
    env,
    mask: hooks.mask ?? ((text: string) => text),
    tapOutgoing(message) {
      const call = readCallKey(message);
      if (call === undefined) return message;
      callOfClientId.set(call.id, call.key);
      return call.message;
    },
    onToolsChanged(source, items) {
      if (source !== ready || stopping) return;
      tools = items;
      hooks.onToolsChanged?.(snapshot());
    },
    wire(source) {
      source.onclose = () => {
        // Until the handshake is over, the failure is reported by the start.
        if (source !== ready || stopping) return;
        void declareCrash('exit', `server ${spec.name} exited`);
      };
      source.onerror = (error) => {
        log.warn('server.error', { server: spec.name, message: error.message });
      };
      // A server that cancels one of its own requests has nothing to cancel
      // here: the Gateway relays none. It can still name a request of the
      // Gateway, and that one is the Session's to hear about. Any other id is
      // ignored.
      source.setNotificationHandler(
        'notifications/cancelled',
        (notification) => {
          const { requestId, reason } = notification.params;
          if (requestId === undefined) return;
          const key = callOfClientId.get(requestId);
          if (key !== undefined) cancelServerCall.get(key)?.(reason);
        },
      );
      // A server's own log goes to the Gateway's journal, never to a Session
      // (C7).
      source.setNotificationHandler('notifications/message', (notification) => {
        const { level, logger, data } = notification.params;
        const traceId = TracedDataSchema.safeParse(data).data?.trace_id;
        log[LOG_LEVEL_OF[level]]('server.message', {
          server: spec.name,
          serverLevel: level,
          ...(logger !== undefined && { logger }),
          message: typeof data === 'string' ? data : JSON.stringify(data),
          ...(traceId !== undefined && { trace_id: traceId }),
        });
        hooks.onServerMessage?.({
          level,
          ...(logger !== undefined && { logger }),
          data,
        });
      });
    },
  });
  const { client, transport, stderr, stderrTail } = connection;
  const { container } = connection.spec;
  tools = connection.tools;

  /** The first of the end of the process and a stuck server wins. */
  async function declareCrash(cause: 'exit' | 'hang', message: string) {
    if (crashed || stopping) return;
    crashed = true;
    probeTimer?.cancel();
    stderr.close();
    if (cause === 'hang') await transport.close().catch(() => {});
    const status = await connection.exitOf();
    hooks.onExit?.({
      cause,
      code: status?.code ?? null,
      signal: status?.signal ?? null,
      message,
      stderrTail: [...stderrTail],
    });
  }

  ready = client;
  log.info('server.started', {
    server: spec.name,
    pid: transport.pid,
    tools: tools.length,
    protocol: client.getNegotiatedProtocolVersion(),
  });

  // `2026-07-28` has no `ping`: the client refuses to send one. A server of
  // that revision is asked `server/discover` instead, which it always answers.
  const modern = client.getProtocolEra() === MODERN_ERA;
  /** Resolves when the server answers within `PROBE_TIMEOUT_MS`, on the platform's clock. */
  async function probe(): Promise<void> {
    const abort = new AbortController();
    const deadline = platform.setTimer(() => abort.abort(), PROBE_TIMEOUT_MS);
    const options = { timeout: PROBE_TIMEOUT_MS, signal: abort.signal };
    try {
      await (modern ? client.discover(options) : client.ping(options));
    } finally {
      deadline.cancel();
    }
  }

  // The probe proves the server is alive, and is no activity. Two in a row
  // that go unanswered make the server stuck: it is stopped and counted as
  // a crash.
  let misses = 0;
  const armProbe = () => {
    probeTimer = platform.setTimer(() => void supervise(), PROBE_INTERVAL_MS);
  };
  async function supervise() {
    if (crashed || stopping) return;
    try {
      await probe();
      misses = 0;
    } catch {
      misses += 1;
    }
    if (crashed || stopping) return;
    if (misses >= PROBE_MISSES_BEFORE_HANG) {
      await declareCrash('hang', `server ${spec.name} stopped answering`);
      return;
    }
    armProbe();
  }
  armProbe();

  return {
    name: spec.name,
    pid: transport.pid,
    // A container runs under dockerd, outside the server's sub-cgroup: its own
    // cgroup is read instead (spec section 8.8), with the env `docker run` had.
    memoryBytes: () =>
      container === undefined
        ? transport.memoryBytes()
        : containerMemoryBytes(
            platform,
            { ...env, ...connection.spec.env },
            container,
          ),
    container,
    snapshot,
    async call(tool, args, options = {}) {
      if (crashed) {
        throw new ServerCallError('crashed', `server ${spec.name} has exited`);
      }
      if (options.needsConfirmation === true && !modern) {
        throw new ConfirmationRefusedError(
          `tool ${tool} needs a confirmation, and server ${spec.name} speaks ${client.getNegotiatedProtocolVersion()}, which cannot ask for one`,
        );
      }
      const key = nextCallKey++;
      let cause: 'session' | 'timeout' | 'server' | undefined;
      let serverReason: string | undefined;
      const controller = new AbortController();
      const abort = (why: NonNullable<typeof cause>, reason?: unknown) => {
        if (cause !== undefined) return;
        cause = why;
        controller.abort(reason ?? why);
      };
      cancelServerCall.set(key, (reason) => {
        serverReason = reason;
        abort('server', reason);
      });

      const { signal: sessionSignal } = options;
      const onSessionAbort = () => abort('session', sessionSignal?.reason);
      if (sessionSignal?.aborted) onSessionAbort();
      else sessionSignal?.addEventListener('abort', onSessionAbort);

      // The Gateway owns the call timeout, on the platform's clock. The SDK
      // gets the same value, always explicitly, as a backstop.
      let timeoutTimer: Timer | undefined;
      const armTimeout = () => {
        timeoutTimer?.cancel();
        timeoutTimer = platform.setTimer(
          () => abort('timeout'),
          spec.callTimeoutMs,
        );
      };
      armTimeout();

      let last: CallProgress = { progress: 0 };
      let finished = false;
      let beatTimer: Timer | undefined;
      const armBeat = () => {
        beatTimer = platform.setTimer(() => {
          if (finished) return;
          armBeat();
          // The probe is no activity: it only proves the server is alive.
          probe()
            .then(() => {
              if (!finished) options.onHeartbeat?.(last);
            })
            .catch(() => {});
        }, HEARTBEAT_INTERVAL_MS);
      };
      if (options.onHeartbeat) armBeat();

      try {
        return await client.request(
          {
            method: 'tools/call',
            params: {
              name: tool,
              arguments: args,
              // A `2025-11-25` server has no `inputRequired` vocabulary.
              ...(modern &&
                options.inputResponses !== undefined && {
                  inputResponses: options.inputResponses,
                }),
              ...(modern &&
                options.requestState !== undefined && {
                  requestState: options.requestState,
                }),
              _meta: {
                [CALL_KEY]: key,
                ...options.trace,
                ...(modern && {
                  [LOG_LEVEL_META_KEY]: options.logLevel ?? DEFAULT_LOG_LEVEL,
                  ...(options.elicitation !== undefined && {
                    [CLIENT_CAPABILITIES_META_KEY]: {
                      elicitation: options.elicitation,
                    },
                  }),
                }),
              },
            },
          },
          {
            // An `inputRequired` result goes back to the Session, which
            // answers it: the Gateway keeps no state in between.
            allowInputRequired: true,
            timeout: spec.callTimeoutMs,
            resetTimeoutOnProgress: true,
            signal: controller.signal,
            // Always set, so the client puts its own token on the request:
            // the Session's never reaches the server.
            onprogress(progress) {
              armTimeout();
              last = {
                progress: progress.progress,
                ...(progress.total !== undefined && { total: progress.total }),
                ...(progress.message !== undefined && {
                  message: progress.message,
                }),
              };
              options.onProgress?.(last);
            },
          },
        );
      } catch (error) {
        if (cause === 'session') throw new CallCancelledError(spec.name);
        if (cause === 'server') {
          throw new ServerCancelledError(spec.name, serverReason);
        }
        if (cause === 'timeout') throw timedOut(spec);
        if (error instanceof SdkError) {
          if (error.code === SdkErrorCode.RequestTimeout) throw timedOut(spec);
          if (error.code === SdkErrorCode.ConnectionClosed) {
            throw new ServerCallError(
              'crashed',
              `server ${spec.name} exited during the call`,
            );
          }
        }
        throw error;
      } finally {
        finished = true;
        timeoutTimer?.cancel();
        beatTimer?.cancel();
        sessionSignal?.removeEventListener('abort', onSessionAbort);
        cancelServerCall.delete(key);
        for (const [id, owner] of callOfClientId) {
          if (owner === key) callOfClientId.delete(id);
        }
      }
    },
    async stop() {
      stopping = true;
      probeTimer?.cancel();
      await client.close();
      stderr.close();
    },
  };
}

function timedOut(
  spec: Pick<ServerSpec, 'name' | 'callTimeoutMs'>,
): ServerCallError {
  return new ServerCallError(
    'timeout',
    `server ${spec.name} did not answer within ${spec.callTimeoutMs} ms`,
  );
}
