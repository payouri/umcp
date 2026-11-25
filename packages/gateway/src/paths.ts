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

/** `$XDG_STATE_HOME/universal-mcp`, or `~/.local/state/universal-mcp`. */
export function stateDir(env: Env, home: string = homedir()): string {
  const base = env.XDG_STATE_HOME
    ? env.XDG_STATE_HOME
    : join(home, '.local', 'state');
  return join(base, 'universal-mcp');
}

/** One JSON file per entry: the entry name is a safe file name. */
export function snapshotsDir(env: Env, home?: string): string {
  return join(stateDir(env, home), 'snapshots');
}

/** `$XDG_DATA_HOME/universal-mcp`, or `~/.local/share/universal-mcp`. */
export function dataDir(env: Env, home: string = homedir()): string {
  const base = env.XDG_DATA_HOME
    ? env.XDG_DATA_HOME
    : join(home, '.local', 'share');
  return join(base, 'universal-mcp');
}

/** The Vault: names in clear, values encrypted (spec section 10.1). */
export function vaultPath(env: Env, home?: string): string {
  return join(dataDir(env, home), 'secrets.json');
}
