import type { Platform } from '@umcp/platform';
import { vaultPath } from '../paths.ts';
import { openVault } from '../vault/vault.ts';
import { fingerprint } from './tokens.ts';

/**
 * Puts a Jeton in the Vault of `env` before the Gateway starts: the Gateway
 * has no way to make the first one itself. For tests that drive it over HTTP.
 */
export async function seedToken(
  platform: Pick<Platform, 'masterKey'>,
  env: Readonly<Record<string, string | undefined>>,
  name: string,
  value: string,
): Promise<void> {
  const vault = await openVault({
    path: vaultPath(env),
    key: await platform.masterKey(),
  });
  await vault.addToken(name, fingerprint(value));
}
