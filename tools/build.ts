import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import tailwind from 'bun-plugin-tailwind';
import { hostTarget, selectTargets } from './build-host.ts';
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

// The CSP refuses the <style> tags that libraries add: the browser logs an
// error each time. The code that adds them goes, and the build stops when it is
// no longer there to remove.
const STYLE_TAGS = [
  {
    // The UI sheet imports sonner/dist/styles.css instead.
    name: 'sonner-without-style-tag',
    file: /[\\/]sonner[\\/]dist[\\/]index\.mjs$/,
    code: /^__insertCSS\(".*"\);$/m,
  },
  {
    // Radix locks the scroll behind a dialog or a list through this one.
    name: 'scroll-lock-without-style-tag',
    file: /[\\/]react-style-singleton[\\/]dist[\\/]es\d+[\\/]singleton\.js$/,
    code: /^ *if \(\(stylesheet = makeStyleTag\(\)\)\) \{\n(?:.*;\n)+ *\}$/m,
  },
];

const withoutStyleTag = ({
  name,
  file,
  code,
}: (typeof STYLE_TAGS)[number]): typeof tailwind => ({
  name,
  setup(build) {
    let loaded = false;
    build.onLoad({ filter: file }, async ({ path }) => {
      loaded = true;
      const source = await readFile(path, 'utf8');
      if (!code.test(source)) {
        throw new Error(
          `${path}: no style tag to remove, check how this version adds its styles`,
        );
      }
      return { contents: source.replace(code, ''), loader: 'js' };
    });
    build.onEnd(() => {
      if (!loaded) {
        throw new Error(
          `${name}: no file matches ${file}, nothing was removed`,
        );
      }
    });
  },
});

// `bun build --compile` on the CLI ignores the `[serve.static]` plugins of
// bunfig.toml, so the Tailwind plugin only runs through the JS API.
// The binary of the machine that builds is `dist/umcp`: the e2e and the
// service run it. The other targets are cross-compiled from the same sources
// into `dist/umcp-<target>`.
const targets = ['linux-x64', 'linux-arm64', 'darwin-arm64'] as const;
type Target = (typeof targets)[number];
const defaultTargets: readonly Target[] = ['linux-x64', 'darwin-arm64'];
const host: Target = hostTarget(process.platform, process.arch, targets);

for (const target of selectTargets(
  process.argv.slice(2),
  host,
  defaultTargets,
  targets,
)) {
  const result = await build(target);
  if (!result.success) {
    for (const log of result.logs) {
      const at = log.position
        ? `${log.position.file}:${log.position.line}:${log.position.column}: `
        : '';
      process.stderr.write(`${at}${log.message}\n`);
    }
    process.exit(1);
  }
}

function build(target: Target) {
  // oxlint-disable-next-line no-restricted-globals -- Tailwind's plugin only applies through Bun.build
  return Bun.build({
    entrypoints: [resolve(root, 'packages/cli/src/main.ts')],
    plugins: [tailwind, ...STYLE_TAGS.map(withoutStyleTag)],
    // Without these the UI bundle ships React's development build.
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    compile: {
      target: `bun-${target}`,
      outfile: resolve(
        root,
        target === host ? 'dist/umcp' : `dist/umcp-${target}`,
      ),
    },
  });
}
