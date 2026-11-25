import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type VaultFile, VaultFileSchema } from '@umcp/contracts';

/**
 * Puts Secrets and Jetons in the Vault the binary will open, through its
 * files: the key file of dev, then `secrets.json` in the format of `contracts`.
 */
export async function seedVault(
  dir: string,
  secrets: Record<string, string>,
  tokens: Record<string, string> = {},
): Promise<void> {
  const home = join(dir, 'universal-mcp');
  await mkdir(home, { recursive: true });
  const raw = crypto.getRandomValues(new Uint8Array(32));
  await writeFile(
    join(home, 'master.key'),
    Buffer.from(raw).toString('base64'),
    {
      mode: 0o600,
    },
  );
  const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, [
    'encrypt',
  ]);
  const encoder = new TextEncoder();
  const at = new Date().toISOString();
  const sealedTokens: Record<string, { hash: string; created_at: string }> = {};
  for (const [name, value] of Object.entries(tokens)) {
    sealedTokens[name] = {
      hash: createHash('sha256').update(value).digest('hex'),
      created_at: at,
    };
  }
  const file: VaultFile = { version: 1, secrets: {}, tokens: sealedTokens };
  for (const [name, value] of Object.entries(secrets)) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const sealed = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: encoder.encode(name) },
      key,
      encoder.encode(value),
    );
    file.secrets[name] = {
      iv: Buffer.from(iv).toString('base64'),
      value: Buffer.from(sealed).toString('base64'),
      created_at: at,
      updated_at: at,
    };
  }
  await writeFile(
    join(home, 'secrets.json'),
    JSON.stringify(VaultFileSchema.parse(file)),
    { mode: 0o600 },
  );
}
