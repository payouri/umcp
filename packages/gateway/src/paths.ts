import { homedir } from 'node:os';
import { join } from 'node:path';

type Env = Readonly<Record<string, string | undefined>>;

/** `$XDG_CONFIG_HOME/universal-mcp`, or `~/.config/universal-mcp`. */
export function configDir(env: Env, home: string = homedir()): string {
  const base = env.XDG_CONFIG_HOME
    ? env.XDG_CONFIG_HOME
    : join(home, '.config');
  return join(base, 'universal-mcp');
}

export function configPath(env: Env, home?: string): string {
  return join(configDir(env, home), 'config.jsonc');
}
