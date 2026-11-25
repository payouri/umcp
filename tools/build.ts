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

// `bun build --compile` on the CLI ignores the `[serve.static]` plugins of
// bunfig.toml, so the Tailwind plugin only runs through the JS API.
// biome-ignore lint/style/noRestrictedGlobals: Bun.build is the only way to apply the Tailwind plugin
const result = await Bun.build({
  entrypoints: [resolve(root, 'packages/cli/src/main.ts')],
  plugins: [tailwind],
  // Without these the UI bundle ships React's development build.
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  compile: { target: 'bun-linux-x64', outfile: resolve(root, 'dist/umcp') },
});

if (!result.success) {
  for (const log of result.logs) process.stderr.write(`${String(log)}\n`);
  process.exit(1);
}
