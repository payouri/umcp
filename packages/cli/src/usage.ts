import { type ParseArgsConfig, parseArgs } from 'node:util';

/** A bad command line: the caller prints the message and the help, exit code 2. */
export class UsageError extends Error {}

export class NotImplementedError extends Error {
  constructor(command: string) {
    super(`umcp ${command} is not implemented yet`);
  }
}

/** parseArgs in strict mode, with its TypeError turned into a UsageError. */
export function parseCommandArgs<T extends ParseArgsConfig>(
  config: T,
  args: string[],
) {
  try {
    return parseArgs({ ...config, args, strict: true, allowPositionals: true });
  } catch (error) {
    if (error instanceof TypeError) throw new UsageError(error.message);
    throw error;
  }
}
