import { isIP } from 'node:net';
import {
  createGateway,
  createImageRegistry,
  type Gateway,
  LOG_FORMATS,
  type LogFormat,
} from '@umcp/gateway';
import {
  createBunPlatform,
  type HttpServer,
  type Platform,
} from '@umcp/platform';
import ui from '@umcp/ui/index.html';
import { selfLauncher } from '../self.ts';
import { parseCommandArgs, UsageError } from '../usage.ts';

export const DEFAULT_PORT = 7337;
export const DEFAULT_HOST = '127.0.0.1';

export interface ServeOptions {
  port: number;
  /** The address to listen on: loopback, unless a container has to be reached from its host. */
  host: string;
  logFormat: LogFormat;
  logPayloads: boolean;
}

export function parseServeArgs(args: string[]): ServeOptions {
  const { values, positionals } = parseCommandArgs(
    {
      options: {
        port: { type: 'string' },
        host: { type: 'string' },
        'log-format': { type: 'string' },
        'log-payloads': { type: 'boolean' },
      },
    },
    args,
  );
  if (positionals.length > 0) {
    throw new UsageError(`serve takes no argument, got "${positionals[0]}"`);
  }

  const port = values.port === undefined ? DEFAULT_PORT : Number(values.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new UsageError(`--port must be an integer from 1 to 65535`);
  }
  const host = values.host ?? DEFAULT_HOST;
  if (isIP(host) === 0) {
    throw new UsageError('--host must be an IP address, such as 0.0.0.0');
  }
  const requested = values['log-format'] ?? 'json';
  const logFormat = LOG_FORMATS.find((format) => format === requested);
  if (logFormat === undefined) {
    throw new UsageError(
      `--log-format must be ${LOG_FORMATS.map((f) => `"${f}"`).join(' or ')}`,
    );
  }
  return {
    port,
    host,
    logFormat,
    logPayloads: values['log-payloads'] === true,
  };
}

export interface ServeDeps {
  platform?: Platform;
  env?: Readonly<Record<string, string | undefined>>;
  /** Resolves with the reason once the Gateway must stop. Defaults to SIGINT and SIGTERM. */
  stopRequested?: Promise<string>;
}

function stopSignal(): Promise<string> {
  return new Promise((resolve) => {
    for (const signal of ['SIGINT', 'SIGTERM'] as const) {
      process.once(signal, () => resolve(signal));
    }
  });
}

/** Runs the Gateway until it is told to stop. Returns the exit code. */
export async function serve(
  args: string[],
  deps: ServeDeps = {},
): Promise<number> {
  const options = parseServeArgs(args);
  const platform = deps.platform ?? createBunPlatform({ env: deps.env });
  const fail = (message: string) => {
    process.stderr.write(`umcp serve: ${message}\n`);
    return 1;
  };

  let gateway: Gateway;
  try {
    gateway = createGateway({
      platform,
      images: createImageRegistry(),
      port: options.port,
      env: deps.env ?? process.env,
      self: selfLauncher(),
      logFormat: options.logFormat,
      logPayloads: options.logPayloads,
    });
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }

  // Listen first: a taken port ends the binary before any server is launched.
  let http: HttpServer;
  try {
    http = await platform.serve({
      port: options.port,
      hostname: options.host,
      fetch: gateway.fetch,
      ui,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EADDRINUSE') {
      return fail(`port ${options.port} is already in use`);
    }
    throw error;
  }

  const stopRequested = deps.stopRequested ?? stopSignal();
  await gateway.start();
  const reason = await stopRequested;
  await gateway.stop(reason);
  await http.stop();
  return 0;
}
