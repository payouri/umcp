import { NotImplementedError, parseCommandArgs, UsageError } from '../usage.ts';

export interface UninstallOptions {
  purge: boolean;
}

export function parseUninstallArgs(args: string[]): UninstallOptions {
  const { values, positionals } = parseCommandArgs(
    { options: { purge: { type: 'boolean' } } },
    args,
  );
  if (positionals.length > 0) {
    throw new UsageError(
      `uninstall takes no argument, got "${positionals[0]}"`,
    );
  }
  return { purge: values.purge ?? false };
}

export function uninstall(args: string[]): Promise<number> {
  parseUninstallArgs(args);
  return Promise.reject(new NotImplementedError('uninstall'));
}
