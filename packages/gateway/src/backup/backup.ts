import {
  type BackupChoice,
  type BackupContent,
  BackupContentSchema,
  type BackupInspection,
  type BackupRestored,
} from '@umcp/contracts';
import { Decrypter, Encrypter } from 'age-encryption';
import type { Logger } from '../log/logger.ts';
import type { SecretsAdmin } from '../secrets/admin.ts';
import { VaultUnavailableError } from '../secrets/admin.ts';
import type { Vault } from '../vault/vault.ts';

/** The file is not an age file, the passphrase does not open it, or it holds no backup. */
export class BackupUnreadableError extends Error {}

/** What the admin API does with the Secrets backup (spec section 10.6). */
export interface BackupAdmin {
  /** The age file, and the name it is downloaded under. */
  export(passphrase: string): Promise<{ file: Uint8Array; filename: string }>;
  /** The names in the file and the conflicts, never a value. Nothing is kept. */
  inspect(file: Uint8Array, passphrase: string): Promise<BackupInspection>;
  /** Writes the new Secrets, and the conflicts the choices overwrite. */
  restore(
    file: Uint8Array,
    passphrase: string,
    choices: Readonly<Record<string, BackupChoice>>,
  ): Promise<BackupRestored>;
}

export interface BackupAdminDeps {
  /** Undefined when the Vault did not open. */
  vault(): Vault | undefined;
  /** Why it did not open. */
  vaultError(): string | undefined;
  secrets: SecretsAdmin;
  log: Logger;
  now?: () => Date;
  /** The scrypt cost of an export, as a power of two: tests lower it. */
  scryptWorkFactor?: number;
}

export function createBackupAdmin(deps: BackupAdminDeps): BackupAdmin {
  const now = deps.now ?? (() => new Date());
  const need = (): Vault => {
    const vault = deps.vault();
    if (vault === undefined) {
      throw new VaultUnavailableError(
        deps.vaultError() ?? 'the Vault is not open yet',
      );
    }
    return vault;
  };

  const open = async (
    file: Uint8Array,
    passphrase: string,
  ): Promise<BackupContent> => {
    const decrypter = new Decrypter();
    decrypter.addPassphrase(passphrase);
    let text: string;
    try {
      text = await decrypter.decrypt(file, 'text');
    } catch {
      throw new BackupUnreadableError(
        'The file is not an age file, or the passphrase does not open it',
      );
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      throw new BackupUnreadableError('The file does not hold a backup');
    }
    const parsed = BackupContentSchema.safeParse(json);
    if (!parsed.success) {
      throw new BackupUnreadableError('The file does not hold a backup');
    }
    return parsed.data;
  };

  const held = (vault: Vault, name: string) => vault.get(name) !== undefined;

  return {
    async export(passphrase) {
      const vault = need();
      const content: BackupContent = {
        format: 1,
        secrets: vault
          .list()
          .map((entry) => ({ name: entry.name, value: entry.value })),
      };
      const encrypter = new Encrypter();
      if (deps.scryptWorkFactor !== undefined) {
        encrypter.setScryptWorkFactor(deps.scryptWorkFactor);
      }
      encrypter.setPassphrase(passphrase);
      const file = await encrypter.encrypt(JSON.stringify(content));
      deps.log.info('backup.exported', { count: content.secrets.length });
      return {
        file,
        filename: `umcp-secrets-${now().toISOString().slice(0, 10)}.age`,
      };
    },

    async inspect(file, passphrase) {
      const vault = need();
      const content = await open(file, passphrase);
      return {
        secrets: content.secrets.map(({ name }) => ({
          name,
          conflict: held(vault, name),
        })),
      };
    },

    async restore(file, passphrase, choices) {
      const vault = need();
      const content = await open(file, passphrase);
      const written: string[] = [];
      const kept: string[] = [];
      for (const { name, value } of content.secrets) {
        if (held(vault, name) && choices[name] !== 'overwrite') {
          kept.push(name);
          continue;
        }
        await deps.secrets.put(name, value);
        written.push(name);
      }
      deps.log.info('backup.restored', { written, kept });
      return { written, kept };
    },
  };
}
