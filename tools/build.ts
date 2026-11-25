import { resolve } from 'node:path';
import tailwind from 'bun-plugin-tailwind';

const root = resolve(import.meta.dir, '..');

// `bun build --compile` on the CLI ignores the `[serve.static]` plugins of
// bunfig.toml, so the Tailwind plugin only runs through the JS API.
// biome-ignore lint/style/noRestrictedGlobals: Bun.build is the only way to apply the Tailwind plugin
const result = await Bun.build({
  entrypoints: [resolve(root, 'packages/cli/src/main.ts')],
  plugins: [tailwind],
  compile: { target: 'bun-linux-x64', outfile: resolve(root, 'dist/umcp') },
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
