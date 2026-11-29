import { join } from 'node:path';

/** Where `umcp install` puts things: fixed under the home directory (spec section 14). */
export function installPaths(home: string) {
  return {
    home,
    binary: join(home, '.local', 'bin', 'umcp'),
    unit: join(home, '.config', 'systemd', 'user', UNIT_NAME),
    plist: join(home, 'Library', 'LaunchAgents', `${AGENT_LABEL}.plist`),
    log: join(home, 'Library', 'Logs', 'universal-mcp.log'),
    sealedKey: join(
      home,
      '.config',
      'credstore.encrypted',
      'universal-mcp-key',
    ),
    claudeSettings: join(home, '.claude', 'settings.json'),
    environmentFile: join(
      home,
      '.config',
      'environment.d',
      '50-universal-mcp.conf',
    ),
  };
}

export const UNIT_NAME = 'umcp.service';

/** The label of the LaunchAgent on macOS, and the name of its plist. */
export const AGENT_LABEL = 'dev.universal-mcp.umcp';

/** The Jeton `install` makes for Claude Code, and the variable Claude Code expands. */
export const TOKEN_NAME = 'claude-code';
export const TOKEN_VARIABLE = 'UMCP_TOKEN';
