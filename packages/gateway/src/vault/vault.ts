import {
  chmod,
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import { dirname } from 'node:path';
import { type VaultFile, VaultFileSchema } from '@umcp/contracts';

/** A Secret as the Gateway keeps it in memory. */
export interface VaultEntry {
  name: string;
  value: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface TokenEntry {
  name: string;
  hash: string;
  createdAt: Date;
}

export interface Vault {
  /** Every Secret, by name. */
  list(): VaultEntry[];
  /** The value, or undefined for a Secret that is not in the Vault. */
  get(name: string): string | undefined;
  /** Encrypts and stores. `created` tells a new Secret from a replaced one. */
  set(
    name: string,
    value: string,
  ): Promise<{ entry: VaultEntry; created: boolean }>;
  /** Whether the Secret existed. */
  delete(name: string): Promise<boolean>;
  tokens(): TokenEntry[];
  addToken(name: string, hash: string): Promise<TokenEntry | undefined>;
  deleteToken(name: string): Promise<boolean>;
}

/** The Vault file cannot be read with the master key: damaged, or another key. */
export class VaultUnreadableError extends Error {}

const IV_BYTES = 12;
const encoder = new TextEncoder();

const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');
const fromBase64 = (text: string) =>
  new Uint8Array(Buffer.from(text, 'base64'));

export interface VaultOptions {
  path: string;
  /** 32 bytes: AES-256. */
  key: Uint8Array;
  now?: () => Date;
  onChange?: (entries: VaultEntry[]) => void;
}

/**
 * Opens the Vault: every value is decrypted once, then served from memory.
 * Each value is AES-256-GCM with its own random IV and its name as associated
 * data, so a value moved under another name no longer opens (spec section 10.1).
 * Rejects with `VaultUnreadableError` when the file does not open.
 */
export async function openVault(options: VaultOptions): Promise<Vault> {
  const now = options.now ?? (() => new Date());
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(options.key),
    'AES-GCM',
    false,
    ['encrypt', 'decrypt'],
  );

  const entries = new Map<string, VaultEntry>();
  const tokens = new Map<string, TokenEntry>();
  // Whatever else the file holds is written back as is.
  let others: Record<string, unknown> = {};

  let text: string | undefined;
  try {
    text = await readFile(options.path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  if (text !== undefined) {
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      throw new VaultUnreadableError('the Vault file is not JSON');
    }
    const parsed = VaultFileSchema.safeParse(raw);
    if (!parsed.success) {
      throw new VaultUnreadableError('the Vault file has an unknown format');
    }
    const {
      version: _version,
      secrets,
      tokens: storedTokens = {},
      ...rest
    } = parsed.data;
    others = rest;
    for (const [name, stored] of Object.entries(storedTokens)) {
      tokens.set(name, {
        name,
        hash: stored.hash,
        createdAt: new Date(stored.created_at),
      });
    }
    for (const [name, stored] of Object.entries(secrets)) {
      try {
        const plain = await crypto.subtle.decrypt(
          {
            name: 'AES-GCM',
            iv: fromBase64(stored.iv),
            additionalData: encoder.encode(name),
          },
          cryptoKey,
          fromBase64(stored.value),
        );
        entries.set(name, {
          name,
          value: new TextDecoder().decode(plain),
          createdAt: new Date(stored.created_at),
          updatedAt: new Date(stored.updated_at),
        });
      } catch {
        throw new VaultUnreadableError(
          `the master key does not open the Secret ${name}`,
        );
      }
    }
  }

  const changed = () => options.onChange?.([...entries.values()]);
  changed();

  async function encrypt(
    entry: VaultEntry,
  ): Promise<VaultFile['secrets'][string]> {
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const sealed = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: encoder.encode(entry.name) },
      cryptoKey,
      encoder.encode(entry.value),
    );
    return {
      iv: toBase64(iv),
      value: toBase64(new Uint8Array(sealed)),
      created_at: entry.createdAt.toISOString(),
      updated_at: entry.updatedAt.toISOString(),
    };
  }

  // Writes follow one another: each saves the state the previous one left.
  let writing: Promise<unknown> = Promise.resolve();
  const persist = (): Promise<void> => {
    const next = writing.then(async () => {
      const secrets: VaultFile['secrets'] = {};
      for (const entry of entries.values()) {
        secrets[entry.name] = await encrypt(entry);
      }
      const file: VaultFile = {
        ...others,
        version: 1,
        secrets,
        tokens: Object.fromEntries(
          [...tokens.values()].map((token) => [
            token.name,
            { hash: token.hash, created_at: token.createdAt.toISOString() },
          ]),
        ),
      };
      await mkdir(dirname(options.path), { recursive: true, mode: 0o700 });
      // Written aside then renamed: a crash never leaves half a file.
      const temporary = `${options.path}.tmp`;
      try {
        await writeFile(temporary, JSON.stringify(file, null, 2), {
          mode: 0o600,
        });
        await chmod(temporary, 0o600);
        await rename(temporary, options.path);
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    });
    writing = next.catch(() => {});
    return next;
  };

  return {
    list: () => [...entries.values()],
    get: (name) => entries.get(name)?.value,
    async set(name, value) {
      const existing = entries.get(name);
      const at = now();
      const entry: VaultEntry = {
        name,
        value,
        createdAt: existing?.createdAt ?? at,
        updatedAt: at,
      };
      entries.set(name, entry);
      changed();
      try {
        await persist();
      } catch (error) {
        // Memory follows the file: a Secret that was not saved is not served.
        if (existing === undefined) entries.delete(name);
        else entries.set(name, existing);
        changed();
        throw error;
      }
      return { entry, created: existing === undefined };
    },
    async delete(name) {
      const existing = entries.get(name);
      if (existing === undefined) return false;
      entries.delete(name);
      changed();
      try {
        await persist();
      } catch (error) {
        entries.set(name, existing);
        changed();
        throw error;
      }
      return true;
    },
    tokens: () => [...tokens.values()],
    async addToken(name, hash) {
      if (tokens.has(name)) return undefined;
      const token: TokenEntry = { name, hash, createdAt: now() };
      tokens.set(name, token);
      try {
        await persist();
      } catch (error) {
        tokens.delete(name);
        throw error;
      }
      return token;
    },
    async deleteToken(name) {
      const existing = tokens.get(name);
      if (existing === undefined) return false;
      tokens.delete(name);
      try {
        await persist();
      } catch (error) {
        tokens.set(name, existing);
        throw error;
      }
      return true;
    },
  };
}
