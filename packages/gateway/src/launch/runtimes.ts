import table from './runtimes.json' with { type: 'json' };

/** One downloadable build of a runtime. */
export interface RuntimeArchive {
  url: string;
  /** Lowercase hex SHA-256 of the archive. */
  sha256: string;
}

export interface RuntimeRelease {
  version: string;
  /** The npm that ships with this node. */
  npm?: string;
  /** By target: `linux-x64`, `linux-arm64`, `darwin-arm64`. */
  archives: Readonly<Record<string, RuntimeArchive>>;
}

export type RuntimeName = 'node' | 'uv';

export type RuntimeTable = Readonly<Record<RuntimeName, RuntimeRelease>>;

/**
 * The runtimes this release of the Gateway downloads, with the SHA-256 of each
 * archive. Embedded in the binary: a bump is a release (spec section 8.4).
 */
export const RUNTIMES: RuntimeTable = table;

/** The directory name of a runtime under `runtimes/`. */
export const runtimeDirName = (name: RuntimeName, table: RuntimeTable) =>
  `${name}-${table[name].version}`;

/** `linux-x64`, `darwin-arm64` and the like, or `undefined` where no runtime is built. */
export function runtimeTarget(
  platform: string = process.platform,
  arch: string = process.arch,
): string | undefined {
  if (platform === 'linux' && (arch === 'x64' || arch === 'arm64')) {
    return `linux-${arch}`;
  }
  if (platform === 'darwin' && arch === 'arm64') return 'darwin-arm64';
  return undefined;
}
