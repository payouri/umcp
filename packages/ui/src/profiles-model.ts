import {
  type DefaultProfile,
  exposedName,
  instructionsBlock,
  joinInstructionBlocks,
  ownsTool,
  type Problem,
  type ServerState,
  type StateServer,
} from '@umcp/contracts';
import { SERVER_NAME_RULE } from './name-fault.ts';

/** The Profile of every server: it is in the default selector, never in the list. */
export const ALL_PROFILE = 'all';

/**
 * Why a name cannot be a new Profile; the catalogue says it, and `nameFault`
 * says what to correct in an `invalid` one.
 */
export type ProfileNameFault = 'empty' | 'reserved' | 'invalid' | 'taken';

export function profileNameError(
  name: string,
  existing: readonly string[],
): ProfileNameFault | undefined {
  if (name === '') return 'empty';
  if (name === ALL_PROFILE) return 'reserved';
  if (!SERVER_NAME_RULE.pattern.test(name)) return 'invalid';
  if (existing.includes(name)) return 'taken';
  return undefined;
}

/** The members after one checkbox changed: added once, or removed, the rest kept. */
export function toggleMember(
  members: readonly string[],
  name: string,
  checked: boolean,
): string[] {
  if (!checked) return members.filter((member) => member !== name);
  return members.includes(name) ? [...members] : [...members, name];
}

/**
 * The servers of the page of a Profile: those the saved Profile holds, then the
 * others, each in the order of the Config. Checking a box moves no row, a save
 * does. A member the Config no longer holds stays listed, to be unchecked.
 */
export function listedServers(
  members: readonly string[],
  saved: readonly string[],
  servers: Record<string, StateServer>,
): string[] {
  const all = [
    ...Object.keys(servers),
    ...[...new Set([...saved, ...members])].filter(
      (member) => servers[member] === undefined,
    ),
  ];
  return [
    ...all.filter((server) => saved.includes(server)),
    ...all.filter((server) => !saved.includes(server)),
  ];
}

/** The states worth a note beside a server's name in the composition editor. */
export type MemberNote = Extract<ServerState, 'disabled' | 'failed'>;

export function memberNote(
  state: ServerState | undefined,
): MemberNote | undefined {
  return state === 'disabled' || state === 'failed' ? state : undefined;
}

/** The Problems a Profile carries, the ones its row shows. */
export function profileProblems(
  problems: readonly Problem[],
  name: string,
): Problem[] {
  return problems.filter(
    ({ carrier }) => carrier.kind === 'profile' && carrier.name === name,
  );
}

/**
 * The choices of the default selector: every Profile, then `all`, then the
 * current default when it names none of them (a default that no longer exists
 * stays visible, so the operator can see it and change it).
 */
export function defaultProfileOptions(
  profiles: readonly string[],
  current?: DefaultProfile['name'],
): string[] {
  const options = [...profiles, ALL_PROFILE];
  if (current !== undefined && !options.includes(current)) {
    options.push(current);
  }
  return options;
}

/** One tool of a server's Snapshot, under the name a Session sees it. */
export interface ToolEntry {
  tool: string;
  exposed: string;
  description?: string | undefined;
  /** What the server declares of the tool, when it does (MCP tool annotations). */
  readOnlyHint?: boolean | undefined;
  destructiveHint?: boolean | undefined;
}

/** The tools of one member of a Profile; undefined while it has no Snapshot. */
export interface MemberTools {
  server: string;
  tools: ToolEntry[] | undefined;
}

/** The tools of each member, in the order of the Config. */
export function memberTools(
  members: readonly string[],
  servers: Record<string, StateServer>,
): MemberTools[] {
  return Object.keys(servers)
    .filter((server) => members.includes(server))
    .map((server) => {
      const snapshot = servers[server]?.snapshot;
      return {
        server,
        tools: snapshot?.tools.map(
          ({ name, description, readOnlyHint, destructiveHint }) => ({
            tool: name,
            exposed: exposedName(server, name),
            description,
            readOnlyHint,
            destructiveHint,
          }),
        ),
      };
    });
}

/**
 * What decides which tools of a Profile a Session sees: the Masque, and the
 * Sélection that takes its place on a server (spec section 7.1).
 */
export interface Exposure {
  hide: readonly string[];
  only: Readonly<Record<string, readonly string[]>>;
}

/** An exposure as a draft holds it, what the functions that change one return. */
export interface ExposureLists {
  hide: string[];
  only: Record<string, string[]>;
}

/** A copy of the exposure, every list its own. */
const copyExposure = (exposure: Exposure): ExposureLists => ({
  hide: [...exposure.hide],
  only: Object.fromEntries(
    Object.entries(exposure.only).map(([server, names]) => [
      server,
      [...names],
    ]),
  ),
});

/** Whether the server is in Sélection: its `hide` lines do not apply. */
export function inSelection(exposure: Exposure, server: string): boolean {
  return Object.hasOwn(exposure.only, server);
}

/**
 * Whether a Session sees the tool, as the Gateway decides it: a server in
 * Sélection exposes only the tools it lists and ignores its `hide` lines; any
 * other server exposes every tool the Masque leaves.
 */
export function isExposed(
  exposure: Exposure,
  server: string,
  exposed: string,
): boolean {
  return inSelection(exposure, server)
    ? (exposure.only[server]?.includes(exposed) ?? false)
    : !exposure.hide.includes(exposed);
}

/** How many of a server's tools a Session sees. */
export function visibleCount(
  exposure: Exposure,
  server: string,
  entries: readonly ToolEntry[],
): number {
  return entries.filter(({ exposed }) => isExposed(exposure, server, exposed))
    .length;
}

/**
 * The list with every given name in or out, once, and no other name touched
 * or moved.
 * The Masque and each Sélection are lists of exact names written through it.
 */
export function setListed(
  list: readonly string[],
  names: Iterable<string>,
  listed: boolean,
): string[] {
  const targets = new Set(names);
  if (!listed) return list.filter((entry) => !targets.has(entry));
  const present = new Set(list);
  return [...list, ...[...targets].filter((name) => !present.has(name))];
}

/**
 * The exposure with every given tool of the server shown or not, and no other
 * name touched: in the Sélection of a server in Sélection, in the Masque
 * otherwise. A row, a group box and a bulk action all write through it.
 */
export function setVisible(
  exposure: Exposure,
  server: string,
  names: Iterable<string>,
  visible: boolean,
): ExposureLists {
  const next = copyExposure(exposure);
  if (inSelection(exposure, server)) {
    next.only[server] = setListed(next.only[server] ?? [], names, visible);
  } else {
    next.hide = setListed(next.hide, names, !visible);
  }
  return next;
}

/** The exposure with the names out of the Masque, whatever server they name: the lines no switch shows. */
export function unhide(
  exposure: Exposure,
  names: Iterable<string>,
): ExposureLists {
  const next = copyExposure(exposure);
  next.hide = setListed(next.hide, names, false);
  return next;
}

/** How a member of a Profile filters its tools: by the Masque or by a Sélection. */
export type ExposureMode = 'mask' | 'selection';

export const modeOf = (exposure: Exposure, server: string): ExposureMode =>
  inSelection(exposure, server) ? 'selection' : 'mask';

/**
 * The exposure with the server in the given mode, the tools of its Snapshot
 * exposed as before. Going to Sélection keeps the visible tools; going back
 * to Masque hides those the Sélection did not keep. Either way the server's
 * own hide lines leave first: a Sélection ignores them, and the Masque is
 * rebuilt from the Sélection. Only the tools the server adds later differ.
 *
 * A switch back to the mode of the saved Profile also takes back from `saved`
 * what the Snapshot cannot rebuild: in Masque the hide lines of names no tool
 * carries, in Sélection the names no tool carries and the hide lines it
 * ignored. None of them exposes a tool today, so the visible tools stay the
 * same, and a round trip ends on the saved Profile.
 */
export function setMode(
  exposure: Exposure,
  server: string,
  entries: readonly ToolEntry[],
  mode: ExposureMode,
  saved: Exposure,
): ExposureLists {
  const { hide: current, only } = copyExposure(exposure);
  if (modeOf(exposure, server) === mode) return { hide: current, only };
  const others = current.filter((name) => !ownsTool(server, name));
  const listed = new Set(entries.map(({ exposed }) => exposed));
  const names = (visible: boolean) =>
    entries
      .filter(({ exposed }) => isExposed(exposure, server, exposed) === visible)
      .map(({ exposed }) => exposed);
  const back = modeOf(saved, server) === mode;
  const savedLines = back
    ? saved.hide.filter((name) => ownsTool(server, name))
    : [];
  if (mode === 'selection') {
    const unlisted = back
      ? (saved.only[server] ?? []).filter((name) => !listed.has(name))
      : [];
    return {
      hide: [...others, ...savedLines],
      only: { ...only, [server]: [...names(true), ...unlisted] },
    };
  }
  return {
    hide: [
      ...others,
      ...names(false),
      ...savedLines.filter((name) => !listed.has(name)),
    ],
    only: Object.fromEntries(
      Object.entries(only).filter(([key]) => key !== server),
    ),
  };
}

/**
 * The names of a server's Sélection that its Snapshot does not list (a typo,
 * a renamed tool), or all of them while it has no Snapshot. No switch shows
 * them, so the page lists them apart, where they can leave the Sélection.
 */
export function unlistedSelected(
  exposure: Exposure,
  server: string,
  entries: readonly ToolEntry[] | undefined,
): string[] {
  const listed = new Set((entries ?? []).map(({ exposed }) => exposed));
  return (
    inSelection(exposure, server) ? (exposure.only[server] ?? []) : []
  ).filter((name) => !listed.has(name));
}

/**
 * The `hide` entries no switch shows: a tool the Snapshots do not list (a
 * typo, a renamed tool), a tool of a server that is no longer a member, or a
 * tool of a server in Sélection, whose switches show the Sélection. Without
 * them listed, the UI could not take them out of the mask.
 */
export function unlistedHidden(
  exposure: Exposure,
  tools: readonly MemberTools[],
): string[] {
  const listed = new Set(
    tools.flatMap(({ server, tools: entries }) =>
      inSelection(exposure, server)
        ? []
        : (entries ?? []).map(({ exposed }) => exposed),
    ),
  );
  return exposure.hide.filter((entry) => !listed.has(entry));
}

/**
 * The text a Profile without its own `instructions` gets from the Gateway:
 * one block per member that has some, in the order of the Config, as the
 * Gateway assembles it, cut at the same limit (spec section 7.4). Undefined when none has any.
 */
export function assembledInstructions(
  members: readonly string[],
  servers: Record<string, StateServer>,
): string | undefined {
  const blocks = Object.entries(servers).flatMap(([server, state]) => {
    if (!members.includes(server) || state.state === 'disabled') return [];
    const text = state.snapshot?.instructions;
    return text === undefined || text === ''
      ? []
      : [instructionsBlock(server, text)];
  });
  return joinInstructionBlocks(blocks).text;
}

/** The tools a Profile exposes out of all those its members list. */
export interface ToolCount {
  visible: number;
  total: number;
  /** Members with no Snapshot: they count for nothing, and the card says so. */
  withoutSnapshot: string[];
}

/**
 * « N / M tools visibles »: the Masque, or the Sélection of a server that has
 * one, applied to the Snapshots of the members.
 */
export function toolCount(
  members: readonly string[],
  exposure: Exposure,
  servers: Record<string, StateServer>,
): ToolCount {
  const count: ToolCount = { visible: 0, total: 0, withoutSnapshot: [] };
  for (const { server, tools } of memberTools(members, servers)) {
    if (tools === undefined) {
      count.withoutSnapshot.push(server);
      continue;
    }
    count.total += tools.length;
    count.visible += visibleCount(exposure, server, tools);
  }
  return count;
}

/** What a tool does, read from its verb: the four groups a server's tools fall into. */
export type ToolNature = 'read' | 'write' | 'destructive' | 'other';

/** The groups in the order they show, `other` last. */
export const TOOL_NATURES: readonly ToolNature[] = [
  'read',
  'write',
  'destructive',
  'other',
];

/** The verbs that name a tool's nature. A name whose verb is not here is `other`. */
export const VERB_NATURE: ReadonlyMap<string, ToolNature> = new Map<
  string,
  ToolNature
>([
  ['list', 'read'],
  ['get', 'read'],
  ['search', 'read'],
  ['create', 'write'],
  ['update', 'write'],
  ['deploy', 'write'],
  ['start', 'write'],
  ['delete', 'destructive'],
  ['remove', 'destructive'],
  ['drop', 'destructive'],
  ['stop', 'destructive'],
]);

/**
 * The nature of a tool, from the verb right after its server's prefix, with
 * `_` or `-` as separator: `coolify_list_applications` reads `list`,
 * `mongo-write_create` reads `create`, `heroku_pg_info` reads `pg` and is `other`.
 * A heuristic: the groups say so.
 */
export function toolNature(server: string, exposed: string): ToolNature {
  const prefix = `${server}_`;
  const rest = exposed.startsWith(prefix)
    ? exposed.slice(prefix.length)
    : exposed;
  const verb = rest.split(/[_-]/, 1)[0]?.toLowerCase() ?? '';
  return VERB_NATURE.get(verb) ?? 'other';
}

/** Whether the server declares at least one of the two annotations on the tool. */
export function isDeclared(
  entry: Pick<ToolEntry, 'readOnlyHint' | 'destructiveHint'>,
): boolean {
  return (
    entry.readOnlyHint !== undefined || entry.destructiveHint !== undefined
  );
}

/**
 * The nature of a tool entry: what the server declares when it annotates the
 * tool, else the verb of its name. `readOnlyHint: true` is a read; otherwise
 * the MCP defaults apply, where `destructiveHint` is true when absent.
 */
export function entryNature(server: string, entry: ToolEntry): ToolNature {
  if (!isDeclared(entry)) return toolNature(server, entry.exposed);
  if (entry.readOnlyHint === true) return 'read';
  return (entry.destructiveHint ?? true) ? 'destructive' : 'write';
}

/** Where a group's grouping comes from: all declared, all from names, or both. */
export type NatureSource = 'declared' | 'name' | 'mixed';

export function natureSource(entries: readonly ToolEntry[]): NatureSource {
  const declared = entries.filter(isDeclared).length;
  if (declared === entries.length) return 'declared';
  return declared === 0 ? 'name' : 'mixed';
}

/** One group of a server's tools, in the order the entries came. */
export interface ToolGroup {
  nature: ToolNature;
  entries: ToolEntry[];
}

/** The groups a server's tools fall into; a group with no tool is left out. */
export function groupTools(
  server: string,
  entries: readonly ToolEntry[],
): ToolGroup[] {
  return TOOL_NATURES.flatMap((nature) => {
    const members = entries.filter(
      (entry) => entryNature(server, entry) === nature,
    );
    return members.length === 0 ? [] : [{ nature, entries: members }];
  });
}

/** Whether a group's switches are all on, all off, or mixed (the tri-state box). */
export type GroupState = 'all' | 'none' | 'mixed';

/** The state of a group's switches: what a Session sees of its tools. */
export function groupState(
  exposure: Exposure,
  server: string,
  entries: readonly ToolEntry[],
): GroupState {
  const visible = visibleCount(exposure, server, entries);
  if (visible === entries.length) return 'all';
  return visible === 0 ? 'none' : 'mixed';
}
