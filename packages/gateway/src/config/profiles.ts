import {
  type DefaultProfile,
  INSTRUCTIONS_LIMIT,
  ProfileNameSchema,
  RESERVED_PROFILE_NAME,
  type Settings,
  SettingsSchema,
  type ValidationError,
} from '@umcp/contracts';
import {
  profileFingerprint,
  readProfile,
  readProfiles,
  readTopLevel,
  removeProfile,
  writeDefaultProfile,
  writeProfile,
  writeSetting,
} from './edit.ts';
import { EntryExistsError, InvalidEntryError } from './entries.ts';
import { type ConfigFile, checkIfMatch, EntryNotFoundError } from './file.ts';
import type { ProfileValue } from './profile-value.ts';

/** A Profile as the file holds it, with the ETag a write must send back. */
export interface StoredProfile extends ProfileValue {
  etag: string;
}

/** The Profile, Default Profile and settings writes of the admin API (spec sections 6.7, 7 and 11.2). */
export interface ProfilesAdmin {
  list(): Promise<Array<StoredProfile & { name: string }>>;
  get(name: string): Promise<StoredProfile>;
  add(name: string, servers: string[]): Promise<StoredProfile>;
  replace(
    name: string,
    profile: ProfileValue,
    ifMatch: string | undefined,
  ): Promise<StoredProfile>;
  remove(name: string, ifMatch: string | undefined): Promise<void>;
  setDefault(value: DefaultProfile): Promise<DefaultProfile>;
  /** The settings the file holds now. */
  getSettings(): Promise<Settings>;
  /** The settings the file holds after the change. */
  patchSettings(change: Settings): Promise<Settings>;
}

const stored = (profile: ProfileValue): StoredProfile => ({
  ...profile,
  etag: profileFingerprint(profile),
});

/** The faults of a Profile name: bad pattern, or the reserved `all`. */
function nameFaults(name: string): ValidationError['errors'] {
  const parsed = ProfileNameSchema.safeParse(name);
  return parsed.success
    ? []
    : parsed.error.issues.map((issue) => ({
        path: 'name',
        message: issue.message,
      }));
}

/** A name listed twice is refused: the API never writes what a hand edit would have deduplicated. */
function memberFaults(
  names: readonly string[],
  field: 'servers' | 'hide',
): ValidationError['errors'] {
  const seen = new Set<string>();
  const faults: ValidationError['errors'] = [];
  names.forEach((name, index) => {
    if (seen.has(name)) {
      faults.push({
        path: `${field}.${index}`,
        message: `${name} is listed twice`,
      });
    }
    seen.add(name);
  });
  return faults;
}

/** The limit holds for a new text: the value the Profile already holds can be written back as it is. */
function instructionsFaults(
  next: string | undefined,
  held: string | undefined,
): ValidationError['errors'] {
  if (
    next === undefined ||
    next.length <= INSTRUCTIONS_LIMIT ||
    next === held
  ) {
    return [];
  }
  return [
    {
      path: 'instructions',
      message: `Too big: expected a string of at most ${INSTRUCTIONS_LIMIT} characters, unless it is the text the Profile already holds`,
    },
  ];
}

/** Each setting stands alone: a hand-written value the schema refuses drops only itself (spec section 6.6). */
function heldSettings(raw: unknown): Settings {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const held: Settings = {};
  for (const key of Object.keys(SettingsSchema.shape) as Array<
    keyof Settings
  >) {
    const parsed = SettingsSchema.shape[key].safeParse(
      (raw as Record<string, unknown>)[key],
    );
    if (parsed.success && parsed.data !== undefined) {
      Object.assign(held, { [key]: parsed.data });
    }
  }
  return held;
}

const refuse = (faults: ValidationError['errors']): void => {
  if (faults.length > 0) throw new InvalidEntryError(faults);
};

export function createProfilesAdmin(deps: { file: ConfigFile }): ProfilesAdmin {
  const { serial, read, commit } = deps.file;

  const existing = (text: string, name: string): ProfileValue => {
    const profile = readProfile(text, name);
    if (profile === undefined) {
      throw new EntryNotFoundError(`No Profile named ${name}`);
    }
    return profile;
  };

  const written = (text: string, op: string, profile: string) =>
    commit(text, 'config.profile_written', { profile, op });

  return {
    list: async () =>
      Object.entries(readProfiles(await read())).map(([name, profile]) => ({
        name,
        ...stored(profile),
      })),

    get: async (name) => stored(existing(await read(), name)),

    add: (name, servers) =>
      serial(async () => {
        const text = await read();
        refuse([...nameFaults(name), ...memberFaults(servers, 'servers')]);
        if (readProfile(text, name) !== undefined) {
          throw new EntryExistsError(`A Profile is already named ${name}`);
        }
        const profile = { servers, hide: [] };
        await written(writeProfile(text, name, profile), 'add', name);
        return stored(profile);
      }),

    replace: (name, profile, ifMatch) =>
      serial(async () => {
        const text = await read();
        refuse(nameFaults(name));
        const current = existing(text, name);
        checkIfMatch(ifMatch, profileFingerprint(current), 'Profile');
        refuse([
          ...memberFaults(profile.servers, 'servers'),
          ...memberFaults(profile.hide, 'hide'),
          ...instructionsFaults(profile.instructions, current.instructions),
        ]);
        await written(writeProfile(text, name, profile), 'replace', name);
        return stored(profile);
      }),

    remove: (name, ifMatch) =>
      serial(async () => {
        const text = await read();
        checkIfMatch(
          ifMatch,
          profileFingerprint(existing(text, name)),
          'Profile',
        );
        await written(removeProfile(text, name), 'remove', name);
      }),

    setDefault: (value) =>
      serial(async () => {
        const text = await read();
        // A name that is no Profile is not written: it would only raise a Problem.
        if (
          value.name !== RESERVED_PROFILE_NAME &&
          readProfile(text, value.name) === undefined
        ) {
          refuse([
            {
              path: 'name',
              message: `${value.name} is not a Profile: create it first, or use ${RESERVED_PROFILE_NAME}`,
            },
          ]);
        }
        await commit(
          writeDefaultProfile(text, value),
          'config.default_profile_written',
          {
            profile: value.name,
            enabled: value.enabled,
          },
        );
        return value;
      }),

    getSettings: async () =>
      heldSettings(readTopLevel(await read(), 'settings')),

    patchSettings: (change) =>
      serial(async () => {
        let text = await read();
        for (const [key, value] of Object.entries(change)) {
          text = writeSetting(text, key, value);
        }
        await commit(text, 'config.settings_written', {
          settings: Object.keys(change),
        });
        return heldSettings(readTopLevel(text, 'settings'));
      }),
  };
}
