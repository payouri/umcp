import { readFileSync } from 'node:fs';

const pinPrefix = 'bun@';

export function pinnedBunVersion(packageManager: string): string {
  if (!packageManager.startsWith(pinPrefix)) {
    throw new Error(
      `packageManager must be "bun@<version>", got "${packageManager}"`,
    );
  }
  return packageManager.slice(pinPrefix.length);
}

export function assertBunVersion(actual: string, pinned: string): void {
  if (actual !== pinned) {
    throw new Error(
      `Bun ${pinned} is pinned by packageManager, but the tests run on ${actual}`,
    );
  }
}

const rootManifest = new URL('../package.json', import.meta.url);
const manifest = JSON.parse(readFileSync(rootManifest, 'utf8')) as {
  packageManager: string;
};
// process.versions.bun is Bun.version without touching the Bun global,
// which oxlint confines to packages/platform.
assertBunVersion(
  process.versions.bun ?? 'unknown',
  pinnedBunVersion(manifest.packageManager),
);
