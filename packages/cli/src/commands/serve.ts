import { NotImplementedError, parseCommandArgs, UsageError } from '../usage.ts';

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

export function serve(args: string[]): Promise<number> {
  parseServeArgs(args);
  return Promise.reject(new NotImplementedError('serve'));
}
