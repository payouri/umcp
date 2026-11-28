import {
  type DefaultProfile,
  exposedName,
  instructionsBlock,
  joinInstructionBlocks,
  type Problem,
  ProfileNameSchema,
  type ServerState,
  type StateServer,
} from '@umcp/contracts';

/** The Profile of every server: it is in the default selector, never in the list. */
export const ALL_PROFILE = 'all';

/** Why a name cannot be a new Profile, in French; undefined when it can. */
export function profileNameError(
  name: string,
  existing: readonly string[],
): string | undefined {
  if (name === ALL_PROFILE) {
    return 'Le nom all est réservé : il désigne tous les Serveurs.';
  }
  if (!ProfileNameSchema.safeParse(name).success) {
    return 'Un nom ne prend que des lettres minuscules, des chiffres et des tirets, 32 caractères au plus.';
  }
  if (existing.includes(name)) return 'Un Profil porte déjà ce nom.';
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

/** The note beside a server's name in the composition editor. */
export function memberNote(state: ServerState | undefined): string | undefined {
  if (state === 'disabled') return 'Désactivé';
  if (state === 'failed') return 'En échec';
  return undefined;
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
        tools: snapshot?.tools.map(({ name }) => ({
          tool: name,
          exposed: exposedName(server, name),
        })),
      };
    });
}

/**
 * The `hide` entries no switch shows: a tool the Snapshots do not list (a
 * typo, a renamed tool) or a tool of a server that is no longer a member.
 * Without them listed, the UI could not take them out of the mask.
 */
export function unlistedHidden(
  hide: readonly string[],
  tools: readonly MemberTools[],
): string[] {
  const listed = new Set(
    tools.flatMap(({ tools: entries }) =>
      (entries ?? []).map(({ exposed }) => exposed),
    ),
  );
  return hide.filter((entry) => !listed.has(entry));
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
