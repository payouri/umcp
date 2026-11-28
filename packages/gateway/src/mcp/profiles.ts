import {
  INSTRUCTIONS_LIMIT,
  instructionsBlock,
  joinInstructionBlocks,
  type Problem,
  RESERVED_PROFILE_NAME,
} from '@umcp/contracts';
import type { ParsedConfig } from '../config/parse.ts';

const has = (record: object, key: string) => Object.hasOwn(record, key);

/**
 * The view a request on `/mcp/<segment>` asks for: `all` or the name of a
 * Profile of the Config. No segment is `/mcp`: the default Profile when it is
 * defined and enabled, else everything. Undefined when the Profile is unknown.
 */
export function resolveView(
  config: ParsedConfig,
  segment: string | undefined,
): string | undefined {
  if (segment === undefined) {
    const { defaultProfile } = config;
    return defaultProfile?.enabled &&
      (defaultProfile.name === RESERVED_PROFILE_NAME ||
        has(config.profiles, defaultProfile.name))
      ? defaultProfile.name
      : RESERVED_PROFILE_NAME;
  }
  return segment === RESERVED_PROFILE_NAME || has(config.profiles, segment)
    ? segment
    : undefined;
}

/** Every view the Gateway serves: `all`, then the Profiles. */
export function viewNames(config: ParsedConfig): string[] {
  return [RESERVED_PROFILE_NAME, ...Object.keys(config.profiles)];
}

/**
 * The enabled servers of a view, in the order of the Config. A name that is
 * not an enabled entry (absent, disabled, invalid) provides nothing.
 */
export function viewServers(config: ParsedConfig, view: string): Set<string> {
  const members =
    view === RESERVED_PROFILE_NAME ? undefined : config.profiles[view]?.servers;
  return new Set(
    config.servers
      .map((spec) => spec.name)
      .filter((name) => members === undefined || members.includes(name)),
  );
}

/** The exposed names a view hides. `all` hides nothing, whatever the Config says. */
export function viewHidden(config: ParsedConfig, view: string): Set<string> {
  return new Set(
    view === RESERVED_PROFILE_NAME ? [] : config.profiles[view]?.hide,
  );
}

export interface InstructionsResult {
  /** Absent when no server of the view has instructions. */
  text: string | undefined;
  truncated: boolean;
}

/**
 * The `instructions` of a view. A Profile's own replace everything, as they
 * are, cut at the limit when written by hand. Otherwise one block per server
 * that has some, in the order of the Config, under the header the spec names;
 * past the limit the last whole blocks fall and a final line says so (spec
 * section 7.4).
 */
export function assembleInstructions(
  config: ParsedConfig,
  view: string,
  instructionsOf: (entry: string) => string | undefined,
): InstructionsResult {
  const own = config.profiles[view]?.instructions;
  if (own !== undefined && own !== '') {
    if (own.length <= INSTRUCTIONS_LIMIT)
      return { text: own, truncated: false };
    const notice = `\n(instructions coupées à ${INSTRUCTIONS_LIMIT} caractères)`;
    return {
      text: own.slice(0, INSTRUCTIONS_LIMIT - notice.length) + notice,
      truncated: true,
    };
  }
  const members = viewServers(config, view);
  const blocks: string[] = [];
  for (const name of members) {
    const instructions = instructionsOf(name);
    if (instructions === undefined || instructions === '') continue;
    blocks.push(instructionsBlock(name, instructions));
  }
  return joinInstructionBlocks(blocks);
}

/**
 * The Problems of the Profiles: a broken reference, a mask on a tool no
 * Snapshot knows (`knownTools` holds the exposed names they provide),
 * instructions cut short.
 */
export function profileProblems(
  config: ParsedConfig,
  instructionsOf: (entry: string) => string | undefined,
  knownTools: ReadonlySet<string>,
): Problem[] {
  const problems: Problem[] = [];
  const known = new Set(config.entries.map((entry) => entry.name));
  for (const view of viewNames(config)) {
    const carrier = { kind: 'profile', name: view } as const;
    const missing = (config.profiles[view]?.servers ?? []).filter(
      (name) => !known.has(name),
    );
    if (missing.length > 0) {
      problems.push({
        code: 'profile_unknown_entry',
        severity: 'warning',
        carrier,
        message: `the Profile cites ${missing.join(', ')}, which is not an entry: it is served with the servers found`,
      });
    }
    const unknownTools = [...viewHidden(config, view)].filter(
      (tool) => !knownTools.has(tool),
    );
    if (unknownTools.length > 0) {
      problems.push({
        code: 'profile_unknown_tool',
        severity: 'warning',
        carrier,
        message: `the Profile hides ${unknownTools.join(', ')}, which no Snapshot knows as a tool: the mask applies if the tool appears`,
      });
    }
    if (assembleInstructions(config, view, instructionsOf).truncated) {
      problems.push({
        code: 'instructions_truncated',
        severity: 'warning',
        carrier,
        message:
          config.profiles[view]?.instructions === undefined
            ? `the instructions pass ${INSTRUCTIONS_LIMIT} characters: the last servers are cut`
            : `the instructions of the Profile pass ${INSTRUCTIONS_LIMIT} characters: they are cut`,
      });
    }
  }
  return problems;
}
