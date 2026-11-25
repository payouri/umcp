import { readFile } from 'node:fs/promises';
import type { Logger } from '../log/logger.ts';
import { parseConfig } from './parse.ts';
import { writeConfigFile } from './write.ts';

/** The Config file cannot be rewritten as it is: fix it by hand first. */
export class ConfigFileError extends Error {}
/** A write came with no `If-Match`. */
export class PreconditionRequiredError extends Error {}
/** The entry or Profile is not the one the caller read (412). */
export class EntryChangedError extends Error {}
/** The name asks for something that is not there (404). */
export class EntryNotFoundError extends Error {}

/** `"abc"`, `W/"abc"` and `*` all name an ETag. */
function matches(ifMatch: string, etag: string): boolean {
  return (
    ifMatch.trim() === '*' || ifMatch.replace(/^W\//, '').trim() === `"${etag}"`
  );
}

/** Refuses a write whose `If-Match` is missing or is not the ETag on disk. */
export function checkIfMatch(
  ifMatch: string | undefined,
  etag: string,
  what: string,
): void {
  if (ifMatch === undefined) {
    throw new PreconditionRequiredError('An If-Match header is required');
  }
  if (!matches(ifMatch, etag)) {
    throw new EntryChangedError(`The ${what} changed: read it again`);
  }
}

export interface ConfigFile {
  /**
   * Runs a read-edit-write one at a time: two at once would lose one. Every
   * admin that writes the Config goes through the same queue.
   */
  serial: <T>(work: () => Promise<T>) => Promise<T>;
  /** The text of the file, which must be one the Gateway can load. */
  read: () => Promise<string>;
  /** Writes the text at once, and logs the event. */
  commit: (
    text: string,
    event: string,
    fields: Record<string, unknown>,
  ) => Promise<void>;
}

export interface ConfigFileDeps {
  configPath: string;
  log: Logger;
}

export function createConfigFile(deps: ConfigFileDeps): ConfigFile {
  let queue: Promise<unknown> = Promise.resolve();
  return {
    serial: (work) => {
      const run = queue.then(work, work);
      queue = run.catch(() => undefined);
      return run;
    },

    read: async () => {
      const text = await readFile(deps.configPath, 'utf8');
      const parsed = parseConfig(text);
      if (!parsed.ok) {
        throw new ConfigFileError(
          `the Config file is in error (${parsed.error.message}): fix it first`,
        );
      }
      return text;
    },

    commit: async (text, event, fields) => {
      await writeConfigFile(deps.configPath, text);
      deps.log.info(event, fields);
    },
  };
}
