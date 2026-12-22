import { z } from 'zod';

/** Below this length a value is masked all the same, but it can no longer be trusted (spec section 10.5). */
export const MIN_RELIABLE_SECRET_LENGTH = 8;

/** One Secret in the Vault file: the name is the key, in clear. */
export const VaultSecretSchema = z.object({
  /** Base64, 12 random bytes. */
  iv: z.string(),
  /** Base64 AES-256-GCM ciphertext, the name as associated data. */
  value: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const VaultTokenSchema = z.object({
  hash: z.string(),
  created_at: z.string(),
});

export const VaultFileSchema = z.looseObject({
  version: z.literal(1),
  secrets: z.record(z.string(), VaultSecretSchema),
  tokens: z.record(z.string(), VaultTokenSchema).optional(),
});
export type VaultFile = z.infer<typeof VaultFileSchema>;
