import { NotImplementedError, parseCommandArgs, UsageError } from '../usage.ts';

export interface ModulesOptions {
  module: string;
}

export function parseModulesArgs(args: string[]): ModulesOptions {
  const { positionals } = parseCommandArgs({ options: {} }, args);
  const [module, ...rest] = positionals;
  if (module === undefined || rest.length > 0) {
    throw new UsageError('modules takes exactly one argument: <module>');
  }
  return { module };
}

export function modules(args: string[]): Promise<number> {
  parseModulesArgs(args);
  return Promise.reject(new NotImplementedError('modules'));
}
