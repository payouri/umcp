import { findModule, serveModule } from '@umcp/modules';
import { parseCommandArgs, UsageError } from '../usage.ts';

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

/** Starts one Module in stdio, with the environment it was launched with. */
export async function modules(
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const { module } = parseModulesArgs(args);
  const definition = findModule(module);
  if (definition === undefined) {
    throw new UsageError(`unknown module "${module}"`);
  }
  const moduleEnv: Record<string, string> = {};
  const missing: string[] = [];
  for (const name of definition.requiredEnv) {
    const value = env[name];
    if (value === undefined || value === '') missing.push(name);
    else moduleEnv[name] = value;
  }
  if (missing.length > 0) {
    throw new UsageError(
      `module "${module}" needs ${missing.join(', ')} in its environment`,
    );
  }
  await serveModule(definition, moduleEnv);
  return 0;
}
