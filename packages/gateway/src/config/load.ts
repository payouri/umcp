import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { configJsonSchema, EMPTY_CONFIG_TEXT } from '@umcp/contracts';
import type { Logger } from '../log/logger.ts';
import {
  EMPTY_PARSED,
  type FileError,
  type ParsedConfig,
  type ParseResult,
  parseConfig,
} from './parse.ts';

export type ConfigStatus =
  | { state: 'ok'; loadedAt: Date }
  | {
      state: 'error';
      /** When the Config now in service was loaded. */
      loadedAt: Date;
      error: FileError;
    };

export interface ConfigStore {
  /**
   * Reads the file again. A file the Gateway cannot use leaves the last valid
   * Config in service and turns the status to `error`. Never throws.
   */
  load(): Promise<ConfigStatus>;
  /** The last valid Config: empty until the first valid read. */
  readonly config: ParsedConfig;
  readonly status: ConfigStatus;
}

async function readOrCreate(
  path: string,
): Promise<{ text: string } | { error: FileError }> {
  try {
    return { text: await readFile(path, 'utf8') };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      return { error: { message: String(error) } };
    }
  }
  try {
    await mkdir(dirname(path), { recursive: true });
    // The Config can still hold a value in clear that was written by hand.
    await writeFile(path, EMPTY_CONFIG_TEXT, { mode: 0o600, flag: 'wx' });
    return { text: EMPTY_CONFIG_TEXT };
  } catch (error) {
    return { error: { message: String(error) } };
  }
}

/**
 * Keeps the Config in service. A file the Gateway cannot use never crashes
 * it, since a crash would only put the unit in a restart loop: the last valid
 * Config stays (none at startup, so no server).
 */
export function createConfigStore(
  path: string,
  log: Logger,
  now: () => Date = () => new Date(),
): ConfigStore {
  let config = EMPTY_PARSED;
  let status: ConfigStatus = { state: 'ok', loadedAt: now() };

  return {
    get config() {
      return config;
    },
    get status() {
      return status;
    },
    async load() {
      const read = await readOrCreate(path);
      const result: ParseResult =
        'text' in read
          ? parseConfig(read.text)
          : { ok: false, error: read.error };
      if (!result.ok) {
        status = {
          state: 'error',
          loadedAt: status.loadedAt,
          error: result.error,
        };
        log.error('config.invalid', { path, ...result.error });
        return status;
      }
      config = result.config;
      status = { state: 'ok', loadedAt: now() };
      for (const problem of config.problems) {
        const fields = {
          carrier: problem.carrier,
          code: problem.code,
          message: problem.message,
        };
        if (problem.code === 'entry_invalid') {
          log.warn('config.entry_invalid', {
            server: problem.carrier.name,
            ...fields,
          });
        } else {
          log.warn('config.problem', fields);
        }
      }
      return status;
    },
  };
}

/** `config.schema.json`, next to the Config: the editor reads it through `$schema`. */
export async function writeConfigSchema(
  dir: string,
  log: Logger,
): Promise<void> {
  const path = join(dir, 'config.schema.json');
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(path, `${JSON.stringify(configJsonSchema(), null, 2)}\n`);
  } catch (error) {
    log.warn('config.schema_unwritable', { path, message: String(error) });
  }
}
