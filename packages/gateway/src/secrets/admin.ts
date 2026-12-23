import {
  type ImportPlaintext,
  type SecretInfo,
  secretRefs,
} from '@umcp/contracts';
import { applyEdits, modify } from 'jsonc-parser';
import type { ConfigFile } from '../config/file.ts';
import type { ConfigStatus } from '../config/load.ts';
import type { EntryOutcome, ServerSpec } from '../config/parse.ts';
import type { Logger } from '../log/logger.ts';
import type { Vault } from '../vault/vault.ts';
import { plaintextSecrets } from './env.ts';

/** The Vault did not open at start: the master key does not match its file. */
export class VaultUnavailableError extends Error {}

/** The Config file cannot be rewritten as it is: it has to be fixed by hand first. */
export class ConfigBlockedError extends Error {}

/** What the admin API does with Secrets (spec section 10.4). */
export interface SecretsAdmin {
  /** Every Secret, never a value. */
  list(): SecretInfo[];
  /** Writes the value, and restarts the entries that reference the Secret. */
  put(name: string, value: string): Promise<SecretInfo>;
  /** Whether the Secret existed. The entries that reference it become `config_missing`. */
  delete(name: string): Promise<boolean>;
  /** Moves every plaintext secret-looking value of the Config into the Vault. */
  importPlaintext(): Promise<ImportPlaintext>;
}

export interface SecretsAdminDeps {
  /** Undefined when the Vault did not open. */
  vault(): Vault | undefined;
  /** Why it did not open. */
  vaultError(): string | undefined;
  log: Logger;
  /** The enabled entries of the Config now in service. */
  servers(): readonly ServerSpec[];
  /** Every entry of the Config now in service, disabled and invalid included. */
  entries(): readonly EntryOutcome[];
  /** The headers of the collector that cite a Secret, in the Config now in service. */
  otelSecretHeaders(): ReadonlyArray<{ header: string; secret: string }>;
  /** "Relancer" without Discovery: each entry drops its instance and re-reads the Vault. */
  restart(entries: readonly string[]): void;
  /** The queue every write of the Config file goes through. */
  file: ConfigFile;
  /** Reads the Config file again and puts it in service, as a change of the file would. */
  reloadConfig(): Promise<ConfigStatus>;
  /**
   * Reads the Config file that `importPlaintext` rewrote: the running servers
   * read its `env` from now on, and nothing restarts.
   */
  adoptEnv(): Promise<void>;
}

export function createSecretsAdmin(deps: SecretsAdminDeps): SecretsAdmin {
  const need = (): Vault => {
    const vault = deps.vault();
    if (vault === undefined) {
      throw new VaultUnavailableError(
        deps.vaultError() ?? 'the Vault is not open yet',
      );
    }
    return vault;
  };
  const entriesOf = (name: string) =>
    deps
      .entries()
      .filter((entry) =>
        (entry.state === 'enabled'
          ? secretRefs(entry.spec.env)
          : entry.secrets
        ).includes(name),
      )
      .map((entry) => entry.name);
  const enabledUsersOf = (name: string) =>
    deps
      .servers()
      .filter((spec) => secretRefs(spec.env).includes(name))
      .map((spec) => spec.name);

  const info = (entry: {
    name: string;
    value: string;
    createdAt: Date;
    updatedAt: Date;
  }): SecretInfo => {
    const entries = entriesOf(entry.name);
    const otelHeaders = deps
      .otelSecretHeaders()
      .filter(({ secret }) => secret === entry.name)
      .map(({ header }) => header);
    const unused = entries.length === 0 && otelHeaders.length === 0;
    return {
      name: entry.name,
      created_at: entry.createdAt.toISOString(),
      updated_at: entry.updatedAt.toISOString(),
      entries,
      otel_headers: otelHeaders,
      state: entry.value === '' ? 'empty' : unused ? 'orphan' : 'ok',
    };
  };

  return {
    list: () => need().list().map(info),

    async put(name, value) {
      const { entry, created } = await need().set(name, value);
      deps.log.info(created ? 'secret.created' : 'secret.updated', { name });
      deps.restart(enabledUsersOf(name));
      return info(entry);
    },

    async delete(name) {
      const existed = await need().delete(name);
      if (existed) {
        deps.log.info('secret.deleted', { name });
        deps.restart(enabledUsersOf(name));
      }
      return existed;
    },

    importPlaintext: () =>
      deps.file.serial(async () => {
        const vault = need();
        const status = await deps.reloadConfig();
        if (status.state === 'error') {
          throw new ConfigBlockedError(
            `the Config file is in error (${status.error.message}): fix it first`,
          );
        }
        let text = await deps.file.read();
        const imported: ImportPlaintext['imported'] = [];
        for (const spec of deps.servers()) {
          for (const found of plaintextSecrets(spec.name, spec.env)) {
            const written = spec.env[found.variable];
            const value =
              typeof written === 'string'
                ? written
                : written?.[found.key ?? ''];
            if (value === undefined) continue;
            // A name that holds another value is not overwritten: the next one is free.
            let secret = found.secret;
            for (let n = 2; ; n++) {
              const held = vault.get(secret);
              if (held === undefined || held === value) break;
              secret = `${found.secret}-${n}`;
            }
            await vault.set(secret, value);
            const path = [
              'mcpServers',
              spec.name,
              'env',
              found.variable,
              ...(found.key === undefined ? [] : [found.key]),
            ];
            text = applyEdits(
              text,
              modify(text, path, `\${secret:${secret}}`, {
                formattingOptions: { insertSpaces: true, tabSize: 2 },
              }),
            );
            imported.push({
              entry: spec.name,
              variable: found.variable,
              ...(found.key !== undefined && { key: found.key }),
              secret,
            });
          }
        }
        if (imported.length > 0) {
          await deps.file.commit(text, 'secrets.imported', {
            names: imported.map((item) => item.secret),
          });
          await deps.adoptEnv();
        }
        return { imported };
      }),
  };
}
