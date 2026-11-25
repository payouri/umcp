import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { EMPTY_CONFIG_TEXT, type TokenCreated } from '@umcp/contracts';
import { createTokens } from './tokens/tokens.ts';
import { openVault } from './vault/vault.ts';

/** Writes the empty Config unless a file is already there. */
export async function ensureConfigFile(path: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  try {
    // The Config can still hold a value in clear that was written by hand.
    await writeFile(path, EMPTY_CONFIG_TEXT, { mode: 0o600, flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
}

export interface EnsureTokenOptions {
  vaultPath: string;
  key: Uint8Array;
  name: string;
}

/**
 * Makes the Jeton `name` when the Vault holds none by that name, for
 * `umcp install`, which runs outside the service. Undefined when it exists:
 * its value is not kept anywhere, only its fingerprint.
 * Rejects with `VaultUnreadableError` when the key does not open the Vault.
 */
export async function ensureToken(
  options: EnsureTokenOptions,
): Promise<TokenCreated | undefined> {
  const vault = await openVault({ path: options.vaultPath, key: options.key });
  if (vault.tokens().some((token) => token.name === options.name)) {
    return undefined;
  }
  const tokens = createTokens({
    vault: () => vault,
    vaultError: () => undefined,
  });
  return tokens.create(options.name);
}
