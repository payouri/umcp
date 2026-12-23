import { basename } from 'node:path';
import {
  type Health,
  type HealthServer,
  MIN_RELIABLE_SECRET_LENGTH,
  type Problem,
} from '@umcp/contracts';
import type { Platform } from '@umcp/platform';
import { createBackupAdmin } from './backup/backup.ts';
import { diffConfigs } from './config/diff.ts';
import { createEntriesAdmin } from './config/entries.ts';
import { createConfigFile } from './config/file.ts';
import {
  type ConfigStore,
  createConfigStore,
  writeConfigSchema,
} from './config/load.ts';
import type { ParsedConfig, ServerSpec } from './config/parse.ts';
import { createProfilesAdmin } from './config/profiles.ts';
import { createVersionsAdmin } from './config/versions.ts';
import { type ConfigWatcher, watchConfig } from './config/watch.ts';
import { createApp } from './http/app.ts';
import {
  createContainerNames,
  gatewayContainerId,
  removeOrphanContainers,
} from './launch/containers.ts';
import type { ImageRegistry } from './launch/image-registry.ts';
import { createManagedRuntimes } from './launch/managed.ts';
import { dockerSocketPreflight } from './launch/preflight.ts';
import { createUpdateChecker, followers } from './launch/versions.ts';
import { createLogger, type LogFormat, type Logger } from './log/logger.ts';
import { createMasker } from './log/masker.ts';
import {
  assembleInstructions,
  profileProblems,
  resolveView,
  viewExposure,
  viewNames,
  viewServers,
} from './mcp/profiles.ts';
import {
  buildToolTable,
  createRelay,
  type Relay,
  restrictTable,
  type ToolTable,
} from './mcp/relay.ts';
import { createMemoryCeiling } from './memory-ceiling.ts';
import { plaintextHeaders, resolveHeaders } from './otel/headers.ts';
import { createOtelExport } from './otel/otel-export.ts';
import {
  configDir,
  configPath,
  dataDir,
  snapshotsDir,
  vaultPath,
} from './paths.ts';
import { collectProblems, type ServerRuntime } from './problems.ts';
import { createSecretsAdmin } from './secrets/admin.ts';
import {
  type AggregatedServer,
  createAggregatedServer,
} from './servers/aggregated-server.ts';
import { baseEnv, type Launcher } from './servers/launch.ts';
import {
  createRuntimeErrorLog,
  type RuntimeErrorLog,
} from './servers/runtime-errors.ts';
import {
  createSnapshotStore,
  type SnapshotStore,
} from './servers/snapshot-store.ts';
import { createTokens } from './tokens/tokens.ts';
import { openVault, type Vault } from './vault/vault.ts';
import { GATEWAY_VERSION } from './version.ts';
import { startWatchdog, type WatchdogBeat } from './watchdog.ts';

/** How long the Gateway waits for the calls in flight when it stops (spec section 9.5). */
export const DRAIN_CAP_MS = 10_000;

/** The level of a Config that sets none: a setting removed from the file goes back to it. */
const DEFAULT_LOG_LEVEL = 'info';

const sameNames = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((name) => b.has(name));

const sameSelections = (
  a: ReadonlyMap<string, ReadonlySet<string>>,
  b: ReadonlyMap<string, ReadonlySet<string>>,
) =>
  a.size === b.size &&
  [...a].every(([server, tools]) => {
    const other = b.get(server);
    return other !== undefined && sameNames(tools, other);
  });

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export interface GatewayDeps {
  platform: Platform;
  /** The port the Gateway listens on: the Host guard is bound to it. */
  port: number;
  env: Readonly<Record<string, string | undefined>>;
  /** What `"command": "umcp"` runs (spec section 8.9). Without it, `umcp` is launched as written. */
  self?: Launcher;
  /** One call per log line. Defaults to a synchronous write on stdout. */
  write?: (line: string) => void;
  logFormat?: LogFormat;
  logPayloads?: boolean;
  /** Where image tags are resolved to digests. Tests pass a fake. */
  images: ImageRegistry;
  /** The scrypt cost of a backup export, as a power of two: tests lower it. */
  scryptWorkFactor?: number;
}

export interface Gateway {
  /** Every route, behind the guard. Answers 503 until `start` has finished. */
  fetch: (request: Request) => Promise<Response>;
  /** The Problems of the current state, errors and warnings. */
  problems(): Problem[];
  /**
   * Reads the Config and the Snapshots, and serves. An entry with no Snapshot
   * is discovered in the background. Never throws on a bad Config or server.
   */
  start(): Promise<void>;
  /**
   * Resolves once the Discoveries that `start` or a reload began have ended,
   * the servers a reload replaced have finished their calls, and the reload
   * that a change of the Config set off has been applied.
   */
  settled(): Promise<void>;
  stop(reason?: string): Promise<void>;
}

export function createGateway(deps: GatewayDeps): Gateway {
  // The logger is the only way out: it hides every Vault value (spec section 10.5).
  const masker = createMasker();
  const secretValue = (name: string) => vault?.get(name);
  const otel = createOtelExport({
    platform: deps.platform,
    mask: masker.maskDeep,
    onLoadFailure: (error) =>
      log.error('otel.load_failed', { message: messageOf(error) }),
    secrets: secretValue,
    // Only an error is worth a line at the default level: an outage has its own.
    onSdkMessage: (severity, message) =>
      log[severity === 'error' ? 'error' : 'debug']('otel.sdk', { message }),
    onUnreachable: ({ endpoint, cause }) =>
      log.warn('otel.unreachable', { endpoint, cause }),
    onReachable: ({ endpoint, lost }) =>
      log.info('otel.reachable', {
        endpoint,
        lost_lines: lost.lines,
        lost_spans: lost.spans,
      }),
  });
  const log: Logger = createLogger({
    write: deps.write ?? ((line) => void process.stdout.write(line)),
    format: deps.logFormat,
    mask: masker.maskDeep,
    tap: otel.line,
  });

  let relaysByView: Map<string, Relay> | undefined;
  let servers: AggregatedServer[] = [];
  let table: ToolTable = { tools: [], routes: new Map(), issues: [] };
  // By entry name: a replaced server goes on numbering where its predecessor stopped.
  const errorLogs = new Map<string, RuntimeErrorLog>();
  const errorLogOf = (name: string): RuntimeErrorLog => {
    let found = errorLogs.get(name);
    if (found === undefined) {
      found = createRuntimeErrorLog({ now: Date.now, mask: masker.mask });
      errorLogs.set(name, found);
    }
    return found;
  };
  const discoveries = new Set<Promise<void>>();
  // Servers that a changed or removed entry replaced: they finish their calls.
  const retired = new Set<AggregatedServer>();
  let snapshots: SnapshotStore | undefined;
  let watcher: ConfigWatcher | undefined;
  let beat: WatchdogBeat | undefined;
  let reloading: Promise<void> = Promise.resolve();
  let stopped = false;
  let vault: Vault | undefined;
  let vaultError: string | undefined;
  const memoryCeiling = createMemoryCeiling({ platform: deps.platform, log });
  const store: ConfigStore = createConfigStore(configPath(deps.env), log);

  const configureExport = (settings: ParsedConfig['settings']) => {
    masker.learn(plaintextHeaders(settings.otel?.headers));
    otel.configure(settings.otel);
  };
  /** The Secrets that suspend the export now. */
  const otelSecrets = () => {
    const resolved = resolveHeaders(
      store.config.settings.otel?.headers,
      secretValue,
    );
    return resolved.ok ? { missing: [], unusable: [] } : resolved;
  };

  const serverNamed = (name: string) =>
    servers.find((server) => server.name === name);

  // The sync part of `restart` drops the instance at once; the old one
  // finishes its calls on its own, so the request does not wait for them.
  const restartInBackground = (server: AggregatedServer) => {
    void server.restart().catch((error: unknown) => {
      log.error('server.restart_failed', {
        server: server.name,
        message: messageOf(error),
      });
    });
  };

  /** Runs behind the reloads already queued, so none puts an older Config back. */
  const queued = <T>(work: () => Promise<T>): Promise<T> => {
    const run = reloading.then(work);
    reloading = run.then(
      () => {},
      () => {},
    );
    return run;
  };

  // A sleeping server is listed too: `/health` tells it from one that crashed.
  const runtime = (): Map<string, ServerRuntime> => {
    const states = new Map<string, ServerRuntime>();
    for (const server of servers) {
      states.set(server.name, {
        state: server.state,
        tools: server.tools.length,
        ...(server.failure !== undefined && { reason: server.failure }),
        ...(server.discoveryError !== undefined && {
          discoveryError: server.discoveryError,
        }),
        ...(server.state === 'config_missing' && { missing: server.missing }),
      });
    }
    return states;
  };

  const MIB = 1024 * 1024;
  const toMib = (bytes: number) => Math.round(bytes / MIB);

  const serverHealth = (
    server: AggregatedServer,
    memoryBytes: number | undefined,
  ): HealthServer => {
    const { lastCrash } = server;
    return {
      state: server.state,
      since: new Date(server.since).toISOString(),
      ...(server.failure !== undefined && {
        reason: masker.mask(server.failure),
      }),
      ...(server.state === 'config_missing' && {
        missing: [...server.missing],
      }),
      ...(server.pid !== undefined && { pid: server.pid }),
      ...(memoryBytes !== undefined && { memory_mib: toMib(memoryBytes) }),
      ...(memoryBytes !== undefined &&
        server.memoryIsContainer && { memory_includes_page_cache: true }),
      in_flight: server.inFlight,
      tools: server.tools.length,
      ...(server.protocol !== undefined && { protocol: server.protocol }),
      crashes: server.crashes,
      ...(lastCrash !== undefined && {
        last_crash: {
          at: new Date(lastCrash.at).toISOString(),
          cause: lastCrash.cause,
          code: lastCrash.code,
          signal: lastCrash.signal,
          stderr_tail: lastCrash.stderrTail.map(masker.mask),
          ...(lastCrash.afterProbe !== undefined && {
            after_probe: {
              outcome: lastCrash.afterProbe.outcome,
              cause: masker.mask(lastCrash.afterProbe.cause),
            },
          }),
        },
      }),
    };
  };

  const healthState = async (): Promise<
    Pick<Health, 'config' | 'memory' | 'servers'>
  > => {
    const { status, config } = store;
    const measured = new Map(
      await Promise.all(
        servers.map(
          async (server) => [server.name, await server.memoryBytes()] as const,
        ),
      ),
    );
    const held = [...measured.values()].filter((bytes) => bytes !== undefined);
    const pss = await deps.platform.gatewayPssBytes();
    const health: Pick<Health, 'config' | 'memory' | 'servers'> = {
      memory: {
        ...(pss !== undefined && { gateway_pss_mib: toMib(pss) }),
        ...(deps.platform.isolation === 'cgroup' && {
          servers_mib: toMib(held.reduce((sum, bytes) => sum + bytes, 0)),
        }),
      },
      config: {
        state: status.state,
        loaded_at: status.loadedAt.toISOString(),
        ...(status.state === 'error'
          ? { ...status.error, message: masker.mask(status.error.message) }
          : {}),
      },
      servers: {},
    };
    for (const entry of config.entries) {
      if (entry.state === 'invalid') {
        health.servers[entry.name] = {
          state: 'invalid',
          reason: masker.mask(entry.reason),
        };
      } else if (entry.state === 'disabled') {
        health.servers[entry.name] = { state: 'disabled' };
      } else {
        const server = serverNamed(entry.name);
        if (server !== undefined) {
          health.servers[entry.name] = serverHealth(
            server,
            measured.get(server.name),
          );
        }
      }
    }
    return health;
  };

  // One queue for every write of the Config file: two at once would lose one.
  const configFile = createConfigFile({
    configPath: configPath(deps.env),
    log,
  });
  const secrets = createSecretsAdmin({
    vault: () => vault,
    vaultError: () => vaultError,
    log,
    servers: () => store.config.servers,
    entries: () => store.config.entries,
    otelSecretHeaders: () => store.config.otelSecretHeaders,
    restart: (entries) => {
      for (const server of servers) {
        if (entries.includes(server.name)) restartInBackground(server);
      }
    },
    file: configFile,
    // Through `apply`: a bare load would leave the watcher nothing to diff, and
    // a change still in its 200 ms of grouping would never be applied.
    reloadConfig: () =>
      queued(async () => {
        await reload();
        return store.status;
      }),
    // Loaded without `apply`: a Secret in place of its value is the same launch.
    adoptEnv: () =>
      queued(async () => {
        await store.load();
        for (const server of servers) {
          const spec = store.config.servers.find(
            (known) => known.name === server.name,
          );
          if (spec !== undefined) server.useEnv(spec.env);
        }
      }),
  });

  const backup = createBackupAdmin({
    vault: () => vault,
    vaultError: () => vaultError,
    secrets,
    log,
    scryptWorkFactor: deps.scryptWorkFactor,
  });

  const tokens = createTokens({
    vault: () => vault,
    vaultError: () => vaultError,
  });
  const entries = createEntriesAdmin({ file: configFile });
  const profiles = createProfilesAdmin({ file: configFile });

  const versionsAdmin = createVersionsAdmin({
    file: configFile,
    followers: (registry, name) => followers(store.config, registry, name),
  });
  const childEnv = baseEnv(deps.env);
  const dockerSocket = deps.env.UMCP_DOCKER_SOCKET;
  // One per Gateway: the containers of its servers carry its label, and no
  // two instances share a name (spec section 8.8).
  const containers = createContainerNames(
    gatewayContainerId(dataDir(deps.env)),
  );
  const preflight =
    dockerSocket === undefined
      ? undefined
      : dockerSocketPreflight(dockerSocket);
  const managed = createManagedRuntimes({
    platform: deps.platform,
    images: deps.images,
    root: dataDir(deps.env),
    env: childEnv,
    defaultVersions: () => store.config.defaultVersions,
    recordDefault: (registry, name, version) =>
      versionsAdmin.record(registry, name, version),
    log,
  });
  const updateChecker = createUpdateChecker({
    platform: deps.platform,
    config: () => store.config,
    fetchLatest: (registry, name) => managed.fetchLatest(registry, name),
    log,
  });

  const problems = (): Problem[] =>
    collectProblems({
      status: store.status,
      config: store.config,
      runtime: runtime(),
      toolIssues: table.issues,
      profileProblems: profileProblems(
        store.config,
        instructionsOf,
        new Set(table.routes.keys()),
      ),
      // `memoryMax` lives in a sub-cgroup: a process group has none.
      memoryMaxApplied: deps.platform.isolation === 'cgroup',
      shortSecrets: (vault?.list() ?? [])
        .filter(
          ({ value }) =>
            value.length > 0 && value.length < MIN_RELIABLE_SECRET_LENGTH,
        )
        .map(({ name }) => name),
      payloadsLogged: deps.logPayloads === true,
      logsExported: store.config.settings.otel !== undefined,
      otelSecrets: otelSecrets(),
      memoryCeiling: memoryCeiling.status(),
      collectorOutage: otel.outage(),
    }).map((problem) => ({
      ...problem,
      message: masker.mask(problem.message),
    }));

  const startedAt = Date.now();
  const app = createApp({
    port: deps.port,
    version: GATEWAY_VERSION,
    uptimeMs: () => Date.now() - startedAt,
    isolation: deps.platform.isolation,
    tokens,
    log,
    ready: () => relaysByView !== undefined,
    bootId: crypto.randomUUID(),
    problems,
    insight: {
      lastErrorSeq: (name) => errorLogs.get(name)?.lastSeq ?? 0,
      lastErrorAt: (name) => errorLogs.get(name)?.last?.at,
      errors: (name, since) =>
        store.config.entries.some((entry) => entry.name === name)
          ? {
              errors: errorLogs.get(name)?.since(since) ?? [],
              last_seq: errorLogs.get(name)?.lastSeq ?? 0,
            }
          : undefined,
      calls: (name) => {
        const now = deps.platform.now();
        return (serverNamed(name)?.calls ?? []).map(
          ({ id, token, tool, startedAt }) => ({
            id,
            ...(token !== undefined && { token }),
            tool,
            elapsed_ms: Math.max(0, Math.round(now - startedAt)),
          }),
        );
      },
      snapshot: (name) => {
        const server = serverNamed(name);
        if (server?.snapshotAt === undefined) return undefined;
        return {
          at: new Date(server.snapshotAt).toISOString(),
          tools: server.tools.map(
            ({ name: tool, description, annotations }) => {
              const { readOnlyHint, destructiveHint } = annotations ?? {};
              return {
                name: tool,
                ...(description !== undefined && { description }),
                ...(typeof readOnlyHint === 'boolean' && { readOnlyHint }),
                ...(typeof destructiveHint === 'boolean' && {
                  destructiveHint,
                }),
              };
            },
          ),
          ...(server.instructions !== undefined && {
            instructions: server.instructions,
          }),
        };
      },
    },
    control: {
      restart: (name) => {
        const server = serverNamed(name);
        if (server === undefined) return undefined;
        restartInBackground(server);
        return server.state;
      },
      stop: async (name) => {
        const server = serverNamed(name);
        if (server === undefined) return undefined;
        await server.stopAll(DRAIN_CAP_MS);
        return server.state;
      },
    },
    secrets,
    backup,
    entries,
    profiles,
    versions: {
      admin: versionsAdmin,
      check: () => updateChecker.check(),
      updates: () => updateChecker.updates(),
    },
    openapi: () => store.config.settings.openapi,
    defaultProfile: () => store.config.defaultProfile,
    measure: {
      prewarm: async () => {
        const launched = servers.filter(
          (server) =>
            server.state !== 'failed' && server.state !== 'config_missing',
        );
        await Promise.all(launched.map((server) => server.prewarm()));
        return {
          servers: Object.fromEntries(
            launched.map((server) => [server.name, server.state]),
          ),
        };
      },
      stopAll: async () => {
        const running = servers.filter((server) => server.running);
        await Promise.all(
          servers.map((server) => server.stopAll(DRAIN_CAP_MS)),
        );
        return { stopped: running.map((server) => server.name) };
      },
    },
    state: healthState,
    mcp: (request, segment, token) => {
      if (relaysByView === undefined) return undefined;
      const view = resolveView(store.config, segment);
      const relay = view === undefined ? undefined : relaysByView.get(view);
      if (relay === undefined) {
        const names = Object.keys(store.config.profiles);
        const asked = segment ?? '';
        log.warn('mcp.unknown_profile', { token, profile: asked });
        return Promise.resolve(
          Response.json(
            {
              error: `Unknown Profile ${asked}. Existing Profiles: ${names.length > 0 ? names.join(', ') : 'none'}. Use all for every server.`,
              profile: asked,
              profiles: names,
            },
            { status: 404 },
          ),
        );
      }
      return relay.fetch(request, token);
    },
  });

  const instructionsOf = (entry: string) => serverNamed(entry)?.instructions;

  /** Tells the Sessions of each view that holds one of `names`. */
  const notifyViewsWith = (names: ReadonlySet<string>) => {
    for (const [view, relay] of relaysByView ?? []) {
      const members = viewServers(store.config, view);
      if ([...names].some((name) => members.has(name))) {
        relay.notifyToolsChanged();
      }
    }
  };

  const makeServer = (spec: ServerSpec): Promise<AggregatedServer> => {
    if (snapshots === undefined) throw new Error('the Gateway has not started');
    return createAggregatedServer({
      spec,
      secrets: secretValue,
      platform: deps.platform,
      log,
      masker,
      env: childEnv,
      self: deps.self,
      containers,
      managed,
      preflight,
      store: snapshots,
      errors: errorLogOf(spec.name),
      onChange: () => {
        table = buildToolTable(servers, log);
        notifyViewsWith(new Set([spec.name]));
      },
    });
  };

  const makeRelay = (view: string): Relay =>
    createRelay(
      () => restrictTable(table, viewExposure(store.config, view)),
      log,
      {
        profile: view,
        masker,
        logPayloads: deps.logPayloads,
        startCall: otel.startCall,
        getInstructions: () =>
          assembleInstructions(store.config, view, instructionsOf).text,
      },
    );

  /** Runs a Discovery or a drain in the background, which `settled` waits for. */
  const inBackground = (work: Promise<void>) => {
    const running = work.finally(() => {
      discoveries.delete(running);
    });
    discoveries.add(running);
  };
  const discover = (server: AggregatedServer) =>
    inBackground(server.discover());

  /**
   * Deletes what the Config in service no longer targets. A retired server may
   * still run from such a folder: the last one to leave sweeps instead.
   */
  const sweepUnused = async () => {
    if (stopped || retired.size > 0) return;
    // It reads its targets from the new Config, so what a Discovery installs stays.
    await managed.sweep(store.config);
  };

  /** A server that leaves: it finishes its calls, takes no new one. */
  const retire = (server: AggregatedServer) => {
    retired.add(server);
    inBackground(
      server.stop().finally(() => {
        retired.delete(server);
        // Queued, it reads the Config that the reloads before it put in service.
        if (retired.size === 0) void queued(sweepUnused);
      }),
    );
  };

  /** Applies a valid Config over the previous one, entry by entry (spec section 6.8). */
  const apply = async (before: ParsedConfig, after: ParsedConfig) => {
    const diff = diffConfigs(before, after);
    // Before the Discoveries below: their installs count under the ceiling.
    await memoryCeiling.apply(after.gatewayMemoryMax);
    const current = new Map(servers.map((server) => [server.name, server]));

    for (const name of [...diff.removed, ...diff.modified]) {
      const old = current.get(name);
      if (old !== undefined) retire(old);
      current.delete(name);
      if (diff.removed.includes(name)) errorLogs.delete(name);
      // No stale tool outlives its entry: a failed Discovery exposes none.
      await snapshots?.remove(name);
    }
    for (const spec of after.servers) {
      if (diff.added.includes(spec.name) || diff.modified.includes(spec.name)) {
        current.set(spec.name, await makeServer(spec));
      }
    }
    for (const spec of diff.retuned) current.get(spec.name)?.setOptions(spec);

    servers = after.servers.flatMap((spec) => {
      const server = current.get(spec.name);
      return server === undefined ? [] : [server];
    });
    table = buildToolTable(servers, log);
    log.setLevel(after.logLevel ?? DEFAULT_LOG_LEVEL);
    configureExport(after.settings);

    const views = new Set(viewNames(after));
    for (const [view, relay] of relaysByView ?? []) {
      if (views.has(view)) continue;
      relaysByView?.delete(view);
      relay.closeStreams();
      void relay.handler.close();
    }
    for (const view of views) {
      if (!relaysByView?.has(view)) relaysByView?.set(view, makeRelay(view));
    }

    const touched = new Set([...diff.added, ...diff.removed, ...diff.modified]);
    const defaultBefore = resolveView(before, undefined);
    const defaultAfter = resolveView(after, undefined);
    for (const [view, relay] of relaysByView ?? []) {
      const was = viewExposure(before, view);
      const now = viewExposure(after, view);
      const reshaped = !sameNames(was.servers, now.servers);
      const touchedHere = [...touched].some(
        (name) => was.servers.has(name) || now.servers.has(name),
      );
      const exposureMoved =
        !sameNames(was.hidden, now.hidden) ||
        !sameSelections(was.selected, now.selected);
      const defaultMoved =
        defaultBefore !== defaultAfter &&
        (view === defaultBefore || view === defaultAfter);
      if (reshaped || touchedHere || exposureMoved || defaultMoved)
        relay.notifyToolsChanged();
    }

    log.info('config.reloaded', {
      added: diff.added,
      removed: diff.removed,
      modified: diff.modified,
      retuned: diff.retuned.map((spec) => spec.name),
    });
    for (const name of [...diff.added, ...diff.modified]) {
      const server = current.get(name);
      if (server !== undefined) discover(server);
    }
    await sweepUnused();
  };

  /** A file the Gateway cannot read leaves the Config in service as it was. */
  const reload = async () => {
    if (stopped || relaysByView === undefined) return;
    const before = store.config;
    const status = await store.load();
    if (status.state === 'error' || stopped) return;
    try {
      await apply(before, store.config);
    } catch (error) {
      // A failed reload must not break the chain: the next change goes on.
      log.error('config.reload_failed', { message: String(error) });
    }
  };

  return {
    fetch: async (request) => app.fetch(request),

    problems,

    async start() {
      // First: a slow start is under the watchdog too.
      beat = startWatchdog(deps.platform, (error) =>
        log.error('watchdog.notify_failed', { message: messageOf(error) }),
      );
      await writeConfigSchema(configDir(deps.env), log);
      await store.load();
      const config = store.config;
      log.setLevel(config.logLevel ?? DEFAULT_LOG_LEVEL);

      await memoryCeiling.apply(config.gatewayMemoryMax);

      try {
        vault = await openVault({
          path: vaultPath(deps.env),
          key: await deps.platform.masterKey(),
          onChange: (entries) => masker.learn(entries),
        });
      } catch (error) {
        // Not a crash: every reference is then a missing Secret, and the
        // servers that need none keep working.
        vaultError = messageOf(error);
        log.error('vault.unreadable', { message: vaultError });
      }
      // Behind the Vault: a header may cite a Secret. The lines of before wait.
      configureExport(config.settings);

      // Before anything is launched: the containers a previous Gateway on this
      // data directory left. Another Gateway's are not labelled with its id.
      await removeOrphanContainers(
        deps.platform,
        childEnv,
        log,
        containers.gateway,
      );

      snapshots = createSnapshotStore(snapshotsDir(deps.env));
      // Nothing is launched here: the tools come from the Snapshots.
      servers = await Promise.all(
        config.servers.map((spec) => makeServer(spec)),
      );
      table = buildToolTable(servers, log);
      relaysByView = new Map(
        viewNames(config).map((view) => [view, makeRelay(view)]),
      );
      log.info('gateway.started', {
        port: deps.port,
        servers: servers.map((server) => server.name),
      });
      for (const server of servers) {
        if (!server.hasSnapshot) discover(server);
      }
      // Behind `start`, like a Discovery: it answers before the sweep ends. A
      // file in error leaves no Config to read targets from: the sweep waits.
      if (store.status.state === 'ok') inBackground(managed.sweep(config));
      updateChecker.start();
      watcher = watchConfig({
        dir: configDir(deps.env),
        fileName: basename(configPath(deps.env)),
        platform: deps.platform,
        log,
        onChange: () => {
          reloading = reloading.then(reload);
        },
      });
    },

    async settled() {
      for (;;) {
        const before = reloading;
        await Promise.all([before, ...discoveries]);
        if (reloading === before && discoveries.size === 0) return;
      }
    },

    async stop(reason = 'stop') {
      log.info('gateway.stopping', { reason });
      stopped = true;
      updateChecker.stop();
      beat?.stop();
      beat = undefined;
      watcher?.close();
      watcher = undefined;
      await reloading;
      const closing = [...(relaysByView?.values() ?? [])];
      for (const relay of closing) relay.closeStreams();
      await Promise.all(
        [...servers, ...retired].map((server) => server.stop(DRAIN_CAP_MS)),
      );
      await Promise.all(closing.map((relay) => relay.handler.close()));
      relaysByView = undefined;
      servers = [];
      retired.clear();
      // Last, so that the lines of the stop itself leave too.
      await otel.close();
    },
  };
}
