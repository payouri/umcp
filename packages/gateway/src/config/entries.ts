import {
  ServerEntrySchema,
  secretUseFaults,
  type ValidationError,
} from '@umcp/contracts';
import { planLaunch } from '../launch/plan.ts';
import {
  addEntry,
  fingerprint,
  readEntry,
  removeEntry,
  replaceEntry,
  setDisabled,
} from './edit.ts';
import {
  type ConfigFile,
  ConfigFileError,
  checkIfMatch,
  EntryChangedError,
  EntryNotFoundError,
  PreconditionRequiredError,
} from './file.ts';

type Entry = Record<string, unknown>;

/** An entry as the file holds it, with the ETag a write must send back. */
export interface StoredEntry {
  entry: Entry;
  etag: string;
}

export class EntryExistsError extends Error {}

export {
  ConfigFileError,
  EntryChangedError,
  EntryNotFoundError,
  PreconditionRequiredError,
};

/** The result would be an invalid entry (422), with each fault's path and message. */
export class InvalidEntryError extends Error {
  constructor(readonly errors: ValidationError['errors']) {
    super(errors.map((e) => `${e.path}: ${e.message}`).join('; '));
  }
}

/** The entry writes of the admin API (spec sections 6.7 and 11.2). */
export interface EntriesAdmin {
  get(name: string): Promise<StoredEntry>;
  add(name: string, entry: Entry): Promise<StoredEntry>;
  replace(
    name: string,
    entry: Entry,
    ifMatch: string | undefined,
  ): Promise<StoredEntry>;
  /** Enabling removes the `disabled` key. */
  setDisabled(
    name: string,
    disabled: boolean,
    ifMatch: string | undefined,
  ): Promise<StoredEntry>;
  /** Also removes the entry from the Profiles that list it, in the same write. */
  remove(name: string, ifMatch: string | undefined): Promise<void>;
}

export interface EntriesAdminDeps {
  file: ConfigFile;
}

/** The faults of an entry the schema or the secret rules refuse. */
function faultsOf(entry: unknown): ValidationError['errors'] {
  const parsed = ServerEntrySchema.safeParse(entry);
  if (!parsed.success) {
    return parsed.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
  }
  const faults = secretUseFaults(parsed.data).map((fault) => {
    const at = fault.indexOf(': ');
    return { path: fault.slice(0, at), message: fault.slice(at + 2) };
  });
  // The launch would refuse this entry, so writing it only moves the failure.
  const plan = planLaunch(parsed.data.command, parsed.data.args ?? []);
  if (plan.kind === 'invalid') {
    faults.push({ path: 'args', message: plan.reason });
  }
  return faults;
}

export function createEntriesAdmin(deps: EntriesAdminDeps): EntriesAdmin {
  const { serial, read } = deps.file;

  const existing = (text: string, name: string): Entry => {
    const entry = readEntry(text, name);
    if (entry === undefined) {
      throw new EntryNotFoundError(`No entry named ${name}`);
    }
    return entry;
  };

  const guarded = (entry: Entry, ifMatch: string | undefined): void =>
    checkIfMatch(ifMatch, fingerprint(entry), 'entry');

  const commit = async (
    name: string,
    op: 'add' | 'replace' | 'enable' | 'disable' | 'remove',
    text: string,
  ): Promise<void> => {
    await deps.file.commit(text, 'config.entry_written', {
      server: name,
      op,
    });
  };

  const stored = (text: string, name: string): StoredEntry => {
    const entry = existing(text, name);
    return { entry, etag: fingerprint(entry) };
  };

  return {
    get: async (name) => stored(await read(), name),

    add: (name, entry) =>
      serial(async () => {
        const text = await read();
        if (readEntry(text, name) !== undefined) {
          throw new EntryExistsError(`An entry is already named ${name}`);
        }
        const faults = faultsOf(entry);
        if (faults.length > 0) throw new InvalidEntryError(faults);
        const next = addEntry(text, name, entry);
        await commit(name, 'add', next);
        return stored(next, name);
      }),

    replace: (name, entry, ifMatch) =>
      serial(async () => {
        const text = await read();
        guarded(existing(text, name), ifMatch);
        const faults = faultsOf(entry);
        if (faults.length > 0) throw new InvalidEntryError(faults);
        const next = replaceEntry(text, name, entry);
        await commit(name, 'replace', next);
        return stored(next, name);
      }),

    setDisabled: (name, disabled, ifMatch) =>
      serial(async () => {
        const text = await read();
        guarded(existing(text, name), ifMatch);
        const next = setDisabled(text, name, disabled);
        const faults = faultsOf(existing(next, name));
        if (faults.length > 0) throw new InvalidEntryError(faults);
        await commit(name, disabled ? 'disable' : 'enable', next);
        return stored(next, name);
      }),

    remove: (name, ifMatch) =>
      serial(async () => {
        const text = await read();
        guarded(existing(text, name), ifMatch);
        await commit(name, 'remove', removeEntry(text, name));
      }),
  };
}
