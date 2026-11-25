import type { Platform } from '@umcp/platform';
import { loadConfig } from './config/load.ts';
import { createApp } from './http/app.ts';
import { createLogger, type LogFormat, type Logger } from './log/logger.ts';
import { buildToolTable, createRelay, type Relay } from './mcp/relay.ts';
import { configPath } from './paths.ts';
import {
  type AggregatedServer,
  startAggregatedServer,
} from './servers/aggregated-server.ts';
import { GATEWAY_VERSION } from './version.ts';

/** The environment variable that holds the one bearer of the V0. */
export const BEARER_ENV = 'UMCP_TOKEN';

/**
 * The name the logs give that bearer, in the `token` field of each line. It is
 * a name, never the bearer itself: the V0 has no named Jetons yet.
 */
export const ENV_TOKEN_NAME = 'env';

/** What a launched server inherits, on top of its entry's own `env`. */
const INHERITED_ENV = ['HOME', 'LOGNAME', 'PATH', 'SHELL', 'TERM', 'USER'];

export interface GatewayDeps {
  platform: Platform;
  /** The port the Gateway listens on: the Host guard is bound to it. */
  port: number;
  env: Readonly<Record<string, string | undefined>>;
  /** One call per log line. Defaults to a synchronous write on stdout. */
  write?: (line: string) => void;
  logFormat?: LogFormat;
}

export interface Gateway {
  /** Every route, behind the guard. Answers 503 until `start` has finished. */
  fetch: (request: Request) => Promise<Response>;
  /** Reads the Config and launches every enabled entry. Never throws on a bad Config or server. */
  start(): Promise<void>;
  stop(reason?: string): Promise<void>;
}

export function createGateway(deps: GatewayDeps): Gateway {
  const bearer = deps.env[BEARER_ENV];
  if (!bearer) {
    throw new Error(`${BEARER_ENV} must hold the bearer token`);
  }
  const log: Logger = createLogger({
    write: deps.write ?? ((line) => void process.stdout.write(line)),
    format: deps.logFormat,
  });

  let relay: Relay | undefined;
  let servers: AggregatedServer[] = [];

  const startedAt = Date.now();
  const app = createApp({
    port: deps.port,
    version: GATEWAY_VERSION,
    uptimeMs: () => Date.now() - startedAt,
    bearer,
    log,
    ready: () => relay !== undefined,
    mcp: (request) => relay?.handler.fetch(request),
  });

  const childEnv = Object.fromEntries(
    INHERITED_ENV.flatMap((key) => {
      const value = deps.env[key];
      return value === undefined ? [] : [[key, value]];
    }),
  );

  return {
    fetch: async (request) => app.fetch(request),

    async start() {
      const config = await loadConfig(configPath(deps.env), log);
      if (config.logLevel) log.setLevel(config.logLevel);

      // A server that fails to start is reported and left out: the Gateway
      // keeps serving the others, and a bad entry never loops the unit.
      const started = await Promise.all(
        config.servers.map(async (spec) => {
          try {
            return await startAggregatedServer(
              spec,
              deps.platform,
              log,
              childEnv,
            );
          } catch (error) {
            log.error('server.failed', {
              server: spec.name,
              message: error instanceof Error ? error.message : String(error),
            });
            return undefined;
          }
        }),
      );
      servers = started.filter((server) => server !== undefined);
      relay = createRelay(buildToolTable(servers, log), log, {
        tokenName: ENV_TOKEN_NAME,
      });
      log.info('gateway.started', {
        port: deps.port,
        servers: servers.map((server) => server.name),
      });
    },

    async stop(reason = 'stop') {
      log.info('gateway.stopping', { reason });
      await relay?.handler.close();
      relay = undefined;
      await Promise.all(servers.map((server) => server.stop()));
      servers = [];
    },
  };
}
