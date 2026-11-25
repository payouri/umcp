import { type Problem, RESERVED_PROFILE_NAME } from '@umcp/contracts';
import type { ParsedConfig } from '../config/parse.ts';

/** What Claude Code loads of a server's `instructions`. */
export const INSTRUCTIONS_LIMIT = 4096;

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
    view === RESERVED_PROFILE_NAME ? undefined : config.profiles[view];
  return new Set(
    config.servers
      .map((spec) => spec.name)
      .filter((name) => members === undefined || members.includes(name)),
  );
}

export interface InstructionsResult {
  /** Absent when no server of the view has instructions. */
  text: string | undefined;
  truncated: boolean;
}

/**
 * The `instructions` of a view: one block per server that has some, in the
 * order of the Config, under the header the spec names. Past the limit the
 * last whole blocks fall and a final line says so (spec section 7.4).
 */
export function assembleInstructions(
  config: ParsedConfig,
  view: string,
  instructionsOf: (entry: string) => string | undefined,
): InstructionsResult {
  const members = viewServers(config, view);
  const blocks: string[] = [];
  for (const name of members) {
    const instructions = instructionsOf(name);
    if (instructions === undefined || instructions === '') continue;
    blocks.push(`## ${name} (tools préfixés ${name}_)\n${instructions}`);
  }
  const join = (parts: string[]) => parts.join('\n\n');
  if (join(blocks).length <= INSTRUCTIONS_LIMIT) {
    return {
      text: blocks.length > 0 ? join(blocks) : undefined,
      truncated: false,
    };
  }
  const notice = `(instructions coupées à ${INSTRUCTIONS_LIMIT} caractères : les derniers serveurs sont omis)`;
  const kept = [...blocks];
  while (
    kept.length > 0 &&
    join([...kept, notice]).length > INSTRUCTIONS_LIMIT
  ) {
    kept.pop();
  }
  return { text: join([...kept, notice]), truncated: true };
}

/** The Problems of the Profiles: a broken reference, instructions cut short. */
export function profileProblems(
  config: ParsedConfig,
  instructionsOf: (entry: string) => string | undefined,
): Problem[] {
  const problems: Problem[] = [];
  const known = new Set(config.entries.map((entry) => entry.name));
  for (const view of viewNames(config)) {
    const carrier = { kind: 'profile', name: view } as const;
    const missing = (config.profiles[view] ?? []).filter(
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
    if (assembleInstructions(config, view, instructionsOf).truncated) {
      problems.push({
        code: 'instructions_truncated',
        severity: 'warning',
        carrier,
        message: `the instructions pass ${INSTRUCTIONS_LIMIT} characters: the last servers are cut`,
      });
    }
  }
  return problems;
}
