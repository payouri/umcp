import { readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwind from 'bun-plugin-tailwind';
import { hostTarget, selectTargets } from './build-host.ts';
import { buildVersion } from './build-version.ts';
import { assertNoLiveMode, devIndex } from './live-mode.ts';
import {
  assertTailwindVersion,
  installedTailwindVersions,
} from './tailwind-version.ts';
import { bundleInputs, thirdPartyLicenses } from './third-party-licenses.ts';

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
  {
    // Only hides the scrollbar of a list, which then shows as the system's.
    name: 'select-viewport-without-style-tag',
    file: /[\\/]react-select[\\/]dist[\\/]index\.mjs$/,
    code: /^ *\/\* @__PURE__ \*\/ jsx\(\n *"style",\n(?:.*\n)*? *\),$/m,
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

const index = resolve(root, 'packages/ui/index.html');

const version = buildVersion(process.env['UMCP_BUILD_VERSION']);

// `bun run dev` builds with --dev: the only build that serves live mode, into a
// binary of its own, so that `dist/umcp install` never copies it.
const dev = process.argv.includes('--dev');
if (!dev) assertNoLiveMode(await readFile(index, 'utf8'));

const devPage: typeof tailwind = {
  name: 'dev-page',
  setup(build) {
    build.onLoad({ filter: /[\\/]ui[\\/]index\.html$/ }, async ({ path }) => ({
      contents: devIndex(await readFile(path, 'utf8')),
      loader: 'html',
    }));
  },
};

// `bun build --compile` on the CLI ignores the `[serve.static]` plugins of
// bunfig.toml, so the Tailwind plugin only runs through the JS API.
// The binary of the machine that builds is `dist/umcp`: the e2e and the
// service run it. The other targets are cross-compiled from the same sources
// into `dist/umcp-<target>`.
const targets = ['linux-x64', 'linux-arm64', 'darwin-arm64'] as const;
type Target = (typeof targets)[number];
const defaultTargets: readonly Target[] = ['linux-x64', 'darwin-arm64'];
const host: Target = hostTarget(process.platform, process.arch, targets);

for (const target of dev
  ? [host]
  : selectTargets(process.argv.slice(2), host, defaultTargets, targets)) {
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
  // For the binary of this machine, the one a release takes from here.
  if (!dev && target === host)
    await writeLicenses(bundleInputs(result.metafile));
}

// What a release attaches beside the binary. Bun's own license comes from its
// repo, see .github/workflows/release-binaries.yml.
async function writeLicenses(inputs: string[]) {
  // The Tailwind rules of the sheet are not among the inputs.
  const tailwindcss = fileURLToPath(
    import.meta.resolve('tailwindcss/package.json'),
  );
  const packages = await thirdPartyLicenses(process.cwd(), [
    ...inputs,
    tailwindcss,
  ]);
  const fonts = resolve(root, 'packages/ui/fonts');
  const fontLicenses = await Promise.all(
    (await readdir(fonts))
      .filter((file) => file.startsWith('OFL-'))
      .toSorted()
      .map((file) => readFile(resolve(fonts, file), 'utf8')),
  );
  await writeFile(
    resolve(root, 'dist/THIRD_PARTY_LICENSES.txt'),
    [packages, ...fontLicenses].join('\n'),
  );
}

function outfile(target: Target): string {
  if (dev) return '.dev/umcp';
  return target === host ? 'dist/umcp' : `dist/umcp-${target}`;
}

function build(target: Target) {
  // oxlint-disable-next-line no-restricted-globals -- Tailwind's plugin only applies through Bun.build
  return Bun.build({
    entrypoints: [resolve(root, 'packages/cli/src/main.ts')],
    plugins: [
      ...(dev ? [devPage] : []),
      tailwind,
      ...STYLE_TAGS.map(withoutStyleTag),
    ],
    // Without these the UI bundle ships React's development build.
    minify: true,
    metafile: true,
    define: {
      'process.env.NODE_ENV': '"production"',
      ...(version === undefined
        ? {}
        : { UMCP_BUILD_VERSION: JSON.stringify(version) }),
    },
    compile: {
      target: `bun-${target}`,
      outfile: resolve(root, outfile(target)),
    },
  });
}
