import {
  type AcceptedVersion,
  isExactVersion,
  type RegistrySchema,
} from '@umcp/contracts';
import type { z } from 'zod';
import { writeDefaultVersion } from './edit.ts';
import { InvalidEntryError } from './entries.ts';
import { type ConfigFile, EntryNotFoundError } from './file.ts';
import { parseConfig } from './parse.ts';

type Registry = z.infer<typeof RegistrySchema>;

/** The Version par défaut writes of the admin API (spec sections 6.7 and 8.2). */
export interface VersionsAdmin {
  /**
   * Writes the version of a package the Config already has a line for, which
   * is what accepting an update does. Entries that follow it are not touched
   * here: the reload of the Config discovers them again.
   */
  accept(
    registry: Registry,
    pkg: string,
    version: string,
  ): Promise<AcceptedVersion>;
  /**
   * Writes the first resolution of `latest`, or the line that replaces one the
   * Config dropped. The line needs no earlier version.
   */
  record(registry: Registry, pkg: string, version: string): Promise<void>;
}

export interface VersionsAdminDeps {
  file: ConfigFile;
  /** The enabled entries of the Config in service that follow the default of a package. */
  followers(registry: Registry, pkg: string): string[];
}

const refuseInexact = (registry: Registry, version: string): void => {
  if (!isExactVersion(version, registry)) {
    throw new InvalidEntryError([
      {
        path: 'version',
        message: 'must be an exact version (no range, tag or wildcard)',
      },
    ]);
  }
};

export function createVersionsAdmin(deps: VersionsAdminDeps): VersionsAdmin {
  const { serial, read, commit } = deps.file;

  const write = (
    text: string,
    registry: Registry,
    pkg: string,
    version: string,
    op: string,
  ) =>
    commit(
      writeDefaultVersion(text, registry, pkg, version),
      'config.default_version_written',
      { registry, package: pkg, version, op },
    );

  return {
    accept: (registry, pkg, version) =>
      serial(async () => {
        refuseInexact(registry, version);
        const text = await read();
        const parsed = parseConfig(text);
        const held = parsed.ok
          ? parsed.config.defaultVersions[registry][pkg]
          : undefined;
        if (held === undefined) {
          throw new EntryNotFoundError(
            `No Version par défaut for ${pkg} on ${registry}`,
          );
        }
        await write(text, registry, pkg, version, 'accept');
        return {
          registry,
          package: pkg,
          version,
          entries: deps.followers(registry, pkg),
        };
      }),

    record: (registry, pkg, version) =>
      serial(async () => {
        refuseInexact(registry, version);
        await write(await read(), registry, pkg, version, 'resolve');
      }),
  };
}
