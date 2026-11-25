import { readFileSync } from 'node:fs';

// bun-plugin-tailwind has no dependencies: its index.mjs bundles its own
// Tailwind compiler, and the bundler leaves the version of the package it
// inlined right after this marker.
const versionMarker =
  /\/\/ \.\.\/tailwindcss\/package\.json\s+var version = "([^"]+)";/;

export function embeddedTailwindVersion(pluginBundle: string): string {
  const version = versionMarker.exec(pluginBundle)?.[1];
  if (version === undefined) {
    throw new Error(
      'bun-plugin-tailwind no longer states the Tailwind version it bundles',
    );
  }
  return version;
}

export function assertTailwindVersion(embedded: string, pinned: string): void {
  if (embedded !== pinned) {
    throw new Error(
      `bun-plugin-tailwind compiles with Tailwind ${embedded}, but the catalog pins tailwindcss ${pinned}`,
    );
  }
}

// Reads both versions from the installed plugin and the root catalog.
export function installedTailwindVersions(): {
  embedded: string;
  pinned: string;
} {
  const plugin = new URL(import.meta.resolve('bun-plugin-tailwind'));
  const manifest = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  ) as { workspaces: { catalog: Record<string, string> } };
  const pinned = manifest.workspaces.catalog.tailwindcss;
  if (pinned === undefined) {
    throw new Error('the catalog does not pin tailwindcss');
  }
  return {
    embedded: embeddedTailwindVersion(readFileSync(plugin, 'utf8')),
    pinned,
  };
}
