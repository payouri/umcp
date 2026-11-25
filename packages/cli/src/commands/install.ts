import { NotImplementedError, parseCommandArgs, UsageError } from '../usage.ts';

export type TokenTarget = 'settings' | 'environment.d' | 'stdout';

const tokenTargets: readonly TokenTarget[] = [
  'settings',
  'environment.d',
  'stdout',
];

export interface InstallOptions {
  atBoot: boolean;
  tokenTo: TokenTarget;
  noClaude: boolean;
}

export function parseInstallArgs(args: string[]): InstallOptions {
  const { values, positionals } = parseCommandArgs(
    {
      options: {
        'at-boot': { type: 'boolean' },
        'token-to': { type: 'string' },
        'no-claude': { type: 'boolean' },
      },
    },
    args,
  );
  if (positionals.length > 0) {
    throw new UsageError(`install takes no argument, got "${positionals[0]}"`);
  }
  const tokenTo = values['token-to'] ?? 'settings';
  const target = tokenTargets.find((candidate) => candidate === tokenTo);
  if (target === undefined) {
    throw new UsageError(
      `--token-to must be one of ${tokenTargets.join(', ')}`,
    );
  }
  return {
    atBoot: values['at-boot'] ?? false,
    tokenTo: target,
    noClaude: values['no-claude'] ?? false,
  };
}

export function install(args: string[]): Promise<number> {
  parseInstallArgs(args);
  return Promise.reject(new NotImplementedError('install'));
}
