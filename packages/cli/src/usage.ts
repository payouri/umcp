import { type ParseArgsConfig, parseArgs } from 'node:util';

/** A bad command line: the caller prints the message and the help, exit code 2. */
export class UsageError extends Error {}

/** A command that could not do its job: the caller prints the message, exit code 1. */
export class CommandError extends Error {}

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
