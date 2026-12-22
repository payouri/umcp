import { createHash } from 'node:crypto';
import { ownsTool } from '@umcp/contracts';
import { applyEdits, type JSONPath, modify, parse } from 'jsonc-parser';
import { type ProfileValue, toProfileValue } from './profile-value.ts';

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

/**
 * Removes the entry, and its name from every Profile that lists it, in the same
 * text. The masks on the entry's tools and its Selection go with it.
 */
export function removeEntry(text: string, name: string): string {
  let edited = set(text, ['mcpServers', name], undefined);
  for (const [profile, value] of Object.entries(readProfiles(edited))) {
    const hide = value.hide.filter((tool) => !ownsTool(name, tool));
    const { [name]: _selection, ...only } = value.only;
    if (
      value.servers.includes(name) ||
      hide.length !== value.hide.length ||
      name in value.only
    ) {
      edited = writeProfile(edited, profile, {
        ...value,
        servers: value.servers.filter((member) => member !== name),
        hide,
        only,
      });
    }
  }
  return edited;
}

const storedProfile = (text: string, name: string): unknown => {
  const root: unknown = parse(text, [], { allowTrailingComma: true });
  const profiles = isObject(root) ? root.profiles : undefined;
  return isObject(profiles) ? profiles[name] : undefined;
};

/**
 * A Profile as the file holds it, in either form, read as the running Config
 * reads it. Undefined when absent or in neither shape.
 */
export function readProfile(
  text: string,
  name: string,
): ProfileValue | undefined {
  return toProfileValue(storedProfile(text, name));
}

/** Every Profile of the file in a readable shape, by name. */
export function readProfiles(text: string): Record<string, ProfileValue> {
  const root: unknown = parse(text, [], { allowTrailingComma: true });
  const profiles = isObject(root) ? root.profiles : undefined;
  if (!isObject(profiles)) return {};
  return Object.fromEntries(
    Object.keys(profiles).flatMap((name) => {
      const value = readProfile(text, name);
      return value === undefined ? [] : [[name, value]];
    }),
  );
}

/**
 * The ETag of a Profile: the order of its servers and of its masks does not
 * count (spec section 7.1), so it is not part of the fingerprint.
 */
export function profileFingerprint({
  servers,
  hide,
  only,
  instructions,
}: ProfileValue): string {
  return fingerprint({
    servers: [...servers].sort(),
    hide: [...hide].sort(),
    only: Object.fromEntries(
      Object.entries(only).map(([server, tools]) => [
        server,
        [...tools].sort(),
      ]),
    ),
    ...(instructions !== undefined && { instructions }),
  });
}

const PROFILE_KEYS: readonly string[] = [
  'servers',
  'hide',
  'only',
  'instructions',
];

/**
 * Writes the Profile `name`, in the list form while it hides nothing, selects
 * nothing and has no instructions. A Profile the file holds as an object is edited field by
 * field, so its comments stay; it keeps the object form while it holds keys
 * the Gateway does not know, which a list would lose.
 */
export function writeProfile(
  text: string,
  name: string,
  { servers, hide, only, instructions }: ProfileValue,
): string {
  const selects = Object.keys(only).length > 0;
  const asObject = {
    servers,
    ...(hide.length > 0 && { hide }),
    ...(selects && { only }),
    ...(instructions !== undefined && { instructions }),
  };
  const asList = hide.length === 0 && !selects && instructions === undefined;
  const before = storedProfile(text, name);
  if (
    isObject(before) &&
    (!asList || Object.keys(before).some((key) => !PROFILE_KEYS.includes(key)))
  ) {
    const known = Object.fromEntries(
      Object.entries(before).filter(([key]) => PROFILE_KEYS.includes(key)),
    );
    return editLeaves(text, ['profiles', name], known, asObject);
  }
  return set(text, ['profiles', name], asList ? servers : asObject);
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
