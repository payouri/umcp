import { type EnvValue, REGISTRIES } from '@umcp/contracts';
import { followedPackages } from '../launch/versions.ts';
import type { ParsedConfig, ServerSpec } from './parse.ts';

/** What changed between two valid Configs, entry by entry (spec section 6.8). */
export interface ConfigDiff {
  /** Enabled now, and not before: a new entry, or one that was re-enabled. */
  added: string[];
  /** Enabled before, and not now: removed, disabled or turned invalid. */
  removed: string[];
  /** Enabled in both, with another `command`, `args` or `env`. */
  modified: string[];
  /**
   * Enabled in both with the same launch, but other options of the Gateway
   * (delays, `memoryMax`, `confirmTools`): not a modified entry, nothing
   * restarts.
   */
  retuned: ServerSpec[];
}

const canonicalEnv = (env: Record<string, EnvValue>) =>
  Object.entries(env).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** What a launch depends on: a change here is a modified entry. */
const launchKey = (spec: ServerSpec) =>
  JSON.stringify([spec.command, spec.args, canonicalEnv(spec.env)]);

/** The options of the Gateway: they apply to the next calls or start. */
const optionsKey = (spec: ServerSpec) =>
  JSON.stringify([
    spec.startupTimeoutMs,
    spec.callTimeoutMs,
    spec.idleTimeoutMs,
    spec.memoryMax ?? null,
    spec.confirmTools ?? [],
  ]);

/**
 * Whether a package this entry follows moved to another Version par défaut.
 * A first resolution (no version before) is not a move: the launch that asked
 * for it is already using that version.
 */
const followedVersionMoved = (
  spec: ServerSpec,
  before: ParsedConfig,
  after: ParsedConfig,
) =>
  REGISTRIES.some((registry) =>
    followedPackages(registry, spec.command, spec.args).some((name) => {
      const was = before.defaultVersions[registry][name];
      const now = after.defaultVersions[registry][name];
      return was !== undefined && now !== undefined && was !== now;
    }),
  );

export function diffConfigs(
  before: ParsedConfig,
  after: ParsedConfig,
): ConfigDiff {
  const old = new Map(before.servers.map((spec) => [spec.name, spec]));
  const next = new Map(after.servers.map((spec) => [spec.name, spec]));
  const diff: ConfigDiff = {
    added: [],
    removed: [...old.keys()].filter((name) => !next.has(name)),
    modified: [],
    retuned: [],
  };
  for (const [name, spec] of next) {
    const previous = old.get(name);
    if (previous === undefined) diff.added.push(name);
    else if (
      launchKey(previous) !== launchKey(spec) ||
      followedVersionMoved(spec, before, after)
    ) {
      diff.modified.push(name);
    } else if (optionsKey(previous) !== optionsKey(spec))
      diff.retuned.push(spec);
  }
  return diff;
}
