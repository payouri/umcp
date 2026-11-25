import { createGateway } from '@umcp/gateway';
import { createBunPlatform, type Platform } from '@umcp/platform';
import ui from '@umcp/ui/index.html';
import { parseCommandArgs, UsageError } from '../usage.ts';

export const DEFAULT_PORT = 7337;

export type LogFormat = 'json' | 'pretty';

export interface ServeOptions {
  port: number;
  logPayloads: boolean;
  logFormat: LogFormat;
}

export function parseServeArgs(args: string[]): ServeOptions {
  const { values, positionals } = parseCommandArgs(
    {
      options: {
        port: { type: 'string' },
        'log-payloads': { type: 'boolean' },
        'log-format': { type: 'string' },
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
  const logFormat = values['log-format'] ?? 'json';
  if (logFormat !== 'json' && logFormat !== 'pretty') {
    throw new UsageError(`--log-format must be "json" or "pretty"`);
  }
  return { port, logPayloads: values['log-payloads'] ?? false, logFormat };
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
  const platform = deps.platform ?? createBunPlatform();
  const fail = (message: string) => {
    process.stderr.write(`umcp serve: ${message}\n`);
    return 1;
  };

  let gateway: ReturnType<typeof createGateway>;
  try {
    gateway = createGateway({
      platform,
      port: options.port,
      env: deps.env ?? process.env,
      logFormat: options.logFormat,
    });
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }

  // Listen first: a taken port ends the binary before any server is launched.
  let http: Awaited<ReturnType<Platform['serve']>>;
  try {
    http = await platform.serve({
      port: options.port,
      hostname: '127.0.0.1',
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
