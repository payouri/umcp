import { createHash } from 'node:crypto';
import { applyEdits, type JSONPath, modify, parse } from 'jsonc-parser';

const FORMATTING = { insertSpaces: true, tabSize: 2, eol: '\n' } as const;

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const set = (text: string, path: JSONPath, value: unknown): string =>
  applyEdits(
    text,
    modify(text, path, value, { formattingOptions: FORMATTING }),
  );

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonical(value[key])]),
  );
}

/**
 * The ETag of an entry: SHA-256 of its parsed form with sorted keys, so a
 * reformatting or a comment edited by hand leaves it unchanged (spec section 6.7).
 */
export function fingerprint(entry: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(entry)))
    .digest('hex')
    .slice(0, 16);
}

/** The entry as the file holds it, valid or not. Undefined when absent. */
export function readEntry(text: string, name: string): Json | undefined {
  const root: unknown = parse(text, [], { allowTrailingComma: true });
  const servers = isObject(root) ? root.mcpServers : undefined;
  const entry = isObject(servers) ? servers[name] : undefined;
  return isObject(entry) ? entry : undefined;
}

export function addEntry(text: string, name: string, entry: Json): string {
  return set(text, ['mcpServers', name], entry);
}

/**
 * One `modify()` per leaf that changed, so the comments around the other
 * leaves stay. An array is a leaf: it is written whole.
 */
function editLeaves(
  text: string,
  path: JSONPath,
  before: unknown,
  after: unknown,
): string {
  if (!isObject(before) || !isObject(after)) {
    return JSON.stringify(canonical(before)) ===
      JSON.stringify(canonical(after))
      ? text
      : set(text, path, after);
  }
  let edited = text;
  for (const key of Object.keys(before)) {
    if (!(key in after)) edited = set(edited, [...path, key], undefined);
  }
  for (const [key, value] of Object.entries(after)) {
    edited =
      key in before
        ? editLeaves(edited, [...path, key], before[key], value)
        : set(edited, [...path, key], value);
  }
  return edited;
}

/** Replaces the entry `name` by `entry`, feuille par feuille. */
export function replaceEntry(text: string, name: string, entry: Json): string {
  const before = readEntry(text, name);
  return editLeaves(text, ['mcpServers', name], before ?? {}, entry);
}

/** Enabling removes the key: `false` is never written (spec section 6.3). */
export function setDisabled(
  text: string,
  name: string,
  disabled: boolean,
): string {
  return set(
    text,
    ['mcpServers', name, 'disabled'],
    disabled ? true : undefined,
  );
}

/** Removes the entry, and its name from every Profile that lists it, in the same text. */
export function removeEntry(text: string, name: string): string {
  let edited = set(text, ['mcpServers', name], undefined);
  const root: unknown = parse(edited, [], { allowTrailingComma: true });
  const profiles = isObject(root) ? root.profiles : undefined;
  if (!isObject(profiles)) return edited;
  for (const [profile, members] of Object.entries(profiles)) {
    if (!Array.isArray(members)) continue;
    // Removing one array element with `modify` can leave broken text: the array is written whole.
    if (members.includes(name)) {
      edited = set(
        edited,
        ['profiles', profile],
        members.filter((member) => member !== name),
      );
    }
  }
  return edited;
}

/** The members of a Profile as the file holds them. Undefined when absent or not a list of names. */
export function readProfile(text: string, name: string): string[] | undefined {
  const root: unknown = parse(text, [], { allowTrailingComma: true });
  const profiles = isObject(root) ? root.profiles : undefined;
  const members = isObject(profiles) ? profiles[name] : undefined;
  return Array.isArray(members) &&
    members.every((member) => typeof member === 'string')
    ? members
    : undefined;
}

/** Every Profile of the file that is a list of names, by name. */
export function readProfiles(text: string): Record<string, string[]> {
  const root: unknown = parse(text, [], { allowTrailingComma: true });
  const profiles = isObject(root) ? root.profiles : undefined;
  if (!isObject(profiles)) return {};
  return Object.fromEntries(
    Object.keys(profiles).flatMap((name) => {
      const members = readProfile(text, name);
      return members === undefined ? [] : [[name, members]];
    }),
  );
}

/**
 * The ETag of a Profile: the order of its members does not count (spec
 * section 7.1), so it is not part of the fingerprint.
 */
export function profileFingerprint(members: readonly string[]): string {
  return fingerprint([...members].sort());
}

/** Writes the Profile `name`. The list is written whole: an array is a leaf. */
export function writeProfile(
  text: string,
  name: string,
  members: readonly string[],
): string {
  return set(text, ['profiles', name], members);
}

export function removeProfile(text: string, name: string): string {
  return set(text, ['profiles', name], undefined);
}

export function writeDefaultProfile(
  text: string,
  value: { name: string; enabled: boolean },
): string {
  return set(text, ['defaultProfile'], value);
}

/** One setting of `settings`, written alone: the other settings and their comments stay. */
export function writeSetting(
  text: string,
  key: string,
  value: unknown,
): string {
  return set(text, ['settings', key], value);
}

/** The `defaultProfile` and `settings` objects as the file holds them. */
export function readTopLevel(
  text: string,
  key: 'defaultProfile' | 'settings',
): Json | undefined {
  const root: unknown = parse(text, [], { allowTrailingComma: true });
  const value = isObject(root) ? root[key] : undefined;
  return isObject(value) ? value : undefined;
}

/** One line of `defaultVersions`, written alone: the other lines and their comments stay. */
export function writeDefaultVersion(
  text: string,
  registry: string,
  pkg: string,
  version: string,
): string {
  return set(text, ['defaultVersions', registry, pkg], version);
}
