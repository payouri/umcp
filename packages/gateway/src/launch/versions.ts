import { REGISTRIES, type RegistrySchema, type Update } from '@umcp/contracts';
import type { Platform, Timer } from '@umcp/platform';
import type { z } from 'zod';
import type { ParsedConfig } from '../config/parse.ts';
import type { Logger } from '../log/logger.ts';
import type { Latest } from './managed.ts';
import { parseImage, planLaunch } from './plan.ts';

/** The registries are asked once a day: the hour is the Gateway's start (spec section 8.2). */
export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

type Registry = z.infer<typeof RegistrySchema>;

/** The packages of a registry an entry follows at `latest`, so that a Version par défaut moves it. */
export function followedPackages(
  registry: Registry,
  command: string,
  args: readonly string[],
): string[] {
  const plan = planLaunch(command, args);
  if (plan.kind !== registry) return [];
  // A tag moves, a digest does not: only a tag has a newer version to follow.
  if (plan.kind === 'docker') {
    const ref = parseImage(plan.image);
    return ref.digest === undefined ? [ref.key] : [];
  }
  return plan.packages
    .filter((pkg) => pkg.version === 'latest')
    .map((pkg) => pkg.name);
}

/** The enabled entries that follow the Version par défaut of a package. */
export function followers(
  config: ParsedConfig,
  registry: Registry,
  name: string,
): string[] {
  return config.servers
    .filter((spec) =>
      followedPackages(registry, spec.command, spec.args).includes(name),
    )
    .map((spec) => spec.name);
}

/** `-1`, `0` or `1`. A pre-release comes before the release it leads to. */
export function compareVersions(a: string, b: string): number {
  const split = (version: string) => {
    const [core = '', pre] = version.split('+')[0]?.split(/-(.*)/s) ?? [];
    return { numbers: core.split('.').map(Number), pre };
  };
  const left = split(a);
  const right = split(b);
  const length = Math.max(left.numbers.length, right.numbers.length);
  for (let i = 0; i < length; i++) {
    const delta = (left.numbers[i] ?? 0) - (right.numbers[i] ?? 0);
    if (delta !== 0) return delta < 0 ? -1 : 1;
  }
  if (left.pre === right.pre) return 0;
  if (left.pre === undefined) return 1;
  if (right.pre === undefined) return -1;
  return left.pre < right.pre ? -1 : 1;
}

export interface UpdateChecker {
  /** The newer versions the last check found, for the packages the Config still follows. */
  updates(): Update[];
  /** Asks the registries now. Never rejects: a package that cannot be read keeps its last answer. */
  check(): Promise<Update[]>;
  /** Arms the daily check. */
  start(): void;
  stop(): void;
}

export interface UpdateCheckerDeps {
  platform: Platform;
  /** The Config in service, read at each use. */
  config(): ParsedConfig;
  /** The latest version of a package, from its registry. */
  fetchLatest(registry: Registry, name: string): Promise<Latest>;
  log: Logger;
}

export function createUpdateChecker(deps: UpdateCheckerDeps): UpdateChecker {
  const { platform, log } = deps;
  // Keyed by registry too: a name can exist on npm and on PyPI.
  const seen = new Map<string, Latest>();
  const keyOf = (registry: Registry, name: string) => `${registry}:${name}`;
  let running: Promise<void> | undefined;
  let timer: Timer | undefined;
  let stopped = false;

  /** Only packages an entry follows: a pinned entry gets no proposal. */
  function updates(): Update[] {
    const config = deps.config();
    const proposals: Update[] = [];
    for (const registry of REGISTRIES) {
      for (const [name, current] of Object.entries(
        config.defaultVersions[registry],
      )) {
        const found = seen.get(keyOf(registry, name));
        const entries = followers(config, registry, name);
        if (
          found === undefined ||
          entries.length === 0 ||
          // Digests have no order: a tag that moved is a proposal.
          (registry === 'docker'
            ? found.version === current
            : compareVersions(found.version, current) <= 0)
        ) {
          continue;
        }
        proposals.push({
          registry,
          package: name,
          current,
          latest: found.version,
          ...(found.publishedAt === undefined
            ? {}
            : { publishedAt: found.publishedAt }),
          entries,
        });
      }
    }
    return proposals;
  }

  async function ask(): Promise<void> {
    const config = deps.config();
    const asked = REGISTRIES.flatMap((registry) =>
      Object.keys(config.defaultVersions[registry])
        .filter((name) => followers(config, registry, name).length > 0)
        .map((name) => ({ registry, name })),
    );
    const keys = asked.map(({ registry, name }) => keyOf(registry, name));
    for (const key of [...seen.keys()]) {
      if (!keys.includes(key)) seen.delete(key);
    }
    // One after the other: npm shares a cache that it locks.
    for (const { registry, name } of asked) {
      try {
        seen.set(keyOf(registry, name), await deps.fetchLatest(registry, name));
      } catch (error) {
        log.warn('versions.check_failed', {
          registry,
          package: name,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    log.info('versions.checked', {
      packages: keys,
      updates: updates().length,
    });
  }

  function check(): Promise<Update[]> {
    running ??= ask().finally(() => {
      running = undefined;
    });
    return running.then(updates);
  }

  function arm() {
    if (stopped) return;
    timer = platform.setTimer(() => {
      void check().finally(arm);
    }, CHECK_INTERVAL_MS);
  }

  return {
    updates,
    check,
    start: arm,
    stop() {
      stopped = true;
      timer?.cancel();
      timer = undefined;
    },
  };
}
