import { DEFAULT_INHERITED_ENV_VARS } from '@modelcontextprotocol/client/stdio';
import { envValueParts, secretRefName } from '@umcp/contracts';
import { findModule } from '@umcp/modules';
import type { ServerSpec } from '../config/parse.ts';

/** The name an entry uses to start the Gateway's own binary (spec section 8.9). */
export const SELF_COMMAND = 'umcp';

/** What `"command": "umcp"` runs: the file that is running, or `bun` on the sources. */
export interface Launcher {
  command: string;
  args: readonly string[];
}

const VARIABLE = /\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g;

/**
 * What every server gets before its own `env` (spec section 8.5): the allow
 * list of the MCP SDK, plus the locale and the runtime directory.
 */
export function baseEnv(
  source: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of [
    ...DEFAULT_INHERITED_ENV_VARS,
    'LANG',
    'XDG_RUNTIME_DIR',
  ]) {
    const value = source[key];
    // An exported shell function, not a value.
    if (value === undefined || value.startsWith('()')) continue;
    env[key] = value;
  }
  return env;
}

/**
 * The environment of a server whose `PATH` starts with the managed folders
 * (spec section 8.4): the `.bin` of the entry's packages, then the managed
 * runtime, then the `PATH` of the Gateway. The entry's own `env` still wins.
 */
export function withManagedPath(
  env: Readonly<Record<string, string>>,
  prefix: readonly string[],
): Record<string, string> {
  if (prefix.length === 0) return { ...env };
  return { ...env, PATH: [...prefix, env.PATH].filter(Boolean).join(':') };
}

/**
 * Expands `${VAR}` and `${VAR:-default}` from `env` (spec section 8.6). A
 * variable that `env` lacks takes its default, or stays as written without
 * one, so that `sh -c` wrappers still see it; `$VAR` without braces is left
 * alone.
 */
export function expandVariables(
  text: string,
  env: Readonly<Record<string, string>>,
): string {
  return text.replace(VARIABLE, (whole, name: string, fallback?: string) => {
    const value = Object.hasOwn(env, name) ? env[name] : undefined;
    return value ?? fallback ?? whole;
  });
}

/** The variables that `command` and `args` expand, each once. */
function expandedNames(spec: Pick<ServerSpec, 'command' | 'args'>): string[] {
  const names = new Set<string>();
  for (const text of [spec.command, ...spec.args]) {
    for (const match of text.matchAll(VARIABLE)) {
      if (match[1] !== undefined) names.add(match[1]);
    }
  }
  return [...names];
}

/**
 * The variables of the command line whose value comes from a Secret: the
 * value ends up in `ps` and `/proc/<pid>/cmdline` (spec section 8.6).
 */
export function secretVariablesInCommandLine(
  spec: Pick<ServerSpec, 'command' | 'args' | 'env'>,
): string[] {
  return expandedNames(spec).filter((name) => {
    const value = Object.hasOwn(spec.env, name) ? spec.env[name] : undefined;
    return (
      value !== undefined &&
      envValueParts(value).some((part) => secretRefName(part) !== undefined)
    );
  });
}

/** The command and arguments to spawn, once `${VAR}` and `umcp` are settled. */
export function resolveCommand(
  spec: Pick<ServerSpec, 'command' | 'args'>,
  env: Readonly<Record<string, string>>,
  self: Launcher | undefined,
): { command: string; args: string[] } {
  const command = expandVariables(spec.command, env);
  const args = spec.args.map((arg) => expandVariables(arg, env));
  if (command === SELF_COMMAND && self !== undefined) {
    return { command: self.command, args: [...self.args, ...args] };
  }
  return { command, args };
}

/** The Module an entry launches: `umcp modules <module>`. */
function moduleOf(
  spec: Pick<ServerSpec, 'command' | 'args'>,
): string | undefined {
  const [verb, name] = spec.args;
  return spec.command === SELF_COMMAND && verb === 'modules' ? name : undefined;
}

/**
 * The variables a Module needs that the entry declares but leaves empty
 * (spec section 12.3). A variable the entry does not declare is absent on
 * purpose: it is not passed, and nothing is raised. A Secret reference that
 * resolves to nothing is told apart by `missingSecrets`.
 */
export function emptyModuleVariables(
  spec: Pick<ServerSpec, 'command' | 'args' | 'env'>,
): string[] {
  const name = moduleOf(spec);
  const definition = name === undefined ? undefined : findModule(name);
  return (definition?.requiredEnv ?? []).filter(
    (variable) =>
      Object.hasOwn(spec.env, variable) && spec.env[variable] === '',
  );
}
