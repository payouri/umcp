import { basename } from 'node:path';
import type { Launcher } from '@umcp/gateway';

const BUN_RUNTIME = /^bun(?:-profile)?(?:\.exe)?$/;

/**
 * What `"command": "umcp"` relaunches (spec section 8.9): the compiled binary
 * itself, or `bun` on the entry script when running from the sources.
 */
export function selfLauncher(
  execPath: string = process.execPath,
  argv: readonly string[] = process.argv,
): Launcher {
  const script = argv[1];
  if (BUN_RUNTIME.test(basename(execPath)) && script !== undefined) {
    return { command: execPath, args: [script] };
  }
  return { command: execPath, args: [] };
}
