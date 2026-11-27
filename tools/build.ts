import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import tailwind from 'bun-plugin-tailwind';
import {
  assertTailwindVersion,
  installedTailwindVersions,
} from './tailwind-version.ts';

const root = resolve(import.meta.dir, '..');

// The plugin compiles with the Tailwind it bundles, not the tailwindcss
// package that `@import "tailwindcss"` reads. Refuse to ship a sheet where the
// two disagree.
const { embedded, pinned } = installedTailwindVersions();
assertTailwindVersion(embedded, pinned);

// sonner adds its sheet through a <style> tag, which the CSP refuses: the
// browser logs an error on each load. The UI sheet imports
// sonner/dist/styles.css instead, and the call that adds the tag goes.
const SONNER_INSERT_CSS = /^__insertCSS\(".*"\);$/m;
async function loadSonnerWithoutStyleTag({ path }: { path: string }) {
  const source = await readFile(path, 'utf8');
  if (!SONNER_INSERT_CSS.test(source)) {
    throw new Error(
      `${path}: no __insertCSS call to remove, check how this sonner adds its styles`,
    );
  }
  return {
    contents: source.replace(SONNER_INSERT_CSS, ''),
    loader: 'js' as const,
  };
}

// `bun build --compile` on the CLI ignores the `[serve.static]` plugins of
// bunfig.toml, so the Tailwind plugin only runs through the JS API.
// biome-ignore lint/style/noRestrictedGlobals: Bun.build is the only way to apply the Tailwind plugin
const result = await Bun.build({
  entrypoints: [resolve(root, 'packages/cli/src/main.ts')],
  plugins: [
    tailwind,
    {
      name: 'sonner-without-style-tag',
      setup(build) {
        build.onLoad(
          { filter: /[\\/]sonner[\\/]dist[\\/]index\.mjs$/ },
          loadSonnerWithoutStyleTag,
        );
      },
    },
  ],
  // Without these the UI bundle ships React's development build.
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  compile: { target: 'bun-linux-x64', outfile: resolve(root, 'dist/umcp') },
});

if (!result.success) {
  for (const log of result.logs) process.stderr.write(`${String(log)}\n`);
  process.exit(1);
}
