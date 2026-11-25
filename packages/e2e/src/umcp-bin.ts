import { resolve } from 'node:path';

const repoRoot = resolve(import.meta.dir, '../../..');

/** The binary under test: UMCP_BIN when set, the build output otherwise. */
export function umcpBin(
  env: Record<string, string | undefined> = process.env,
): string {
  const fromEnv = env.UMCP_BIN;
  return fromEnv ? resolve(fromEnv) : resolve(repoRoot, 'dist/umcp');
}
