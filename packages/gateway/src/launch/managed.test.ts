import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  createFakePlatform,
  type FakePlatform,
  type RunOptions,
  type RunResult,
} from '@umcp/platform';
import { EMPTY_PARSED, type ParsedConfig } from '../config/parse.ts';
import { createLogger } from '../log/logger.ts';
import type { ImageDigest } from './image-registry.ts';
import { createManagedRuntimes, InstallError } from './managed.ts';
import type { RuntimeTable } from './runtimes.ts';

const TABLE: RuntimeTable = {
  node: {
    version: '1.0.0',
    npm: '9.0.0',
    archives: {
      'linux-x64': {
        url: 'https://example.test/node.tgz',
        sha256: 'a'.repeat(64),
      },
    },
  },
  uv: {
    version: '2.0.0',
    archives: {
      'linux-x64': {
        url: 'https://example.test/uv.tgz',
        sha256: 'b'.repeat(64),
      },
    },
  },
};

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'umcp-managed-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** What a promise rejects with, or `undefined` when it does not reject. */
const rejection = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (caught: unknown) => caught,
  );

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

/** The folder an `npm install --prefix <dir>` of the fake writes to. */
const prefixOf = (options: RunOptions) =>
  options.args[options.args.indexOf('--prefix') + 1] as string;

/** What any `npm install` leaves: the package.json of the prefix and the one of the package. */
async function npmTree(run: RunOptions): Promise<void> {
  const spec = run.args.at(-1) as string;
  const at = spec.lastIndexOf('@');
  const name = spec.slice(0, at);
  const dir = join(prefixOf(run), 'node_modules', name);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(prefixOf(run), 'package.json'),
    JSON.stringify({ dependencies: { [name]: spec.slice(at + 1) } }),
  );
  await writeFile(join(dir, 'package.json'), '{}');
}

/** A package that declares one executable, named after it. */
async function withBinString(run: RunOptions): Promise<void> {
  const spec = run.args.at(-1) as string;
  const name = spec.slice(0, spec.lastIndexOf('@'));
  const dir = join(prefixOf(run), 'node_modules', name);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'package.json'), JSON.stringify({ bin: 'cli.js' }));
}

interface Setup {
  /** What `npm install` leaves in the prefix: `bin` files and package.json by package. */
  installed?: (options: RunOptions) => Promise<void>;
  npmInstall?: (options: RunOptions) => RunResult;
  tar?: () => RunResult;
  latest?: Record<string, string>;
  /**
   * npm has a newer version of itself to announce, as with a fresh cache: it
   * prints the notice after its answer unless told `--no-update-notifier`.
   */
  updateNotice?: boolean;
  download?: () => void;
  defaultVersions?: Record<string, string>;
  /** `recordDefault` rejects: the Config cannot be written. */
  recordFails?: boolean;
  target?: string | undefined;
  /** What `uv pip compile` prints for a package, by normalised name. */
  pypiLatest?: Record<string, string>;
  /** What `uv tool install` leaves: runs for the spec `name==version`. */
  uvInstall?: (options: RunOptions) => Promise<RunResult | undefined>;
  pypiDefaults?: Record<string, string>;
  /** `defaultVersions.docker`: `image:tag` to digest. */
  dockerDefaults?: Record<string, string>;
  /** What the registry answers for an `image:tag`, by key. */
  digests?: Record<string, ImageDigest>;
  /** The `image:tag` the local daemon holds, for `docker image inspect`. */
  localImages?: string[];
}

function setup(options: Setup = {}) {
  const recorded: Array<[string, string, string]> = [];
  const resolves: string[] = [];
  const platform: FakePlatform = createFakePlatform(
    {},
    {
      async run(run) {
        if (run.command === 'docker') {
          const held = options.localImages?.includes(run.args.at(-1) as string);
          return held === true
            ? { code: 0, output: `${DIGEST_A}\n` }
            : { code: 1, output: 'Error: No such image' };
        }
        if (run.command === 'tar')
          return options.tar?.() ?? { code: 0, output: '' };
        if (run.command.endsWith('/uv')) {
          if (run.args[1] === 'compile') {
            const name = (await readFile(run.args[2] as string, 'utf8')).trim();
            const version = options.pypiLatest?.[name];
            return version === undefined
              ? { code: 1, output: 'No solution found' }
              : {
                  code: 0,
                  output: `dep==0.1.0\n${name.toUpperCase()}==${version}\n`,
                };
          }
          const custom = await options.uvInstall?.(run);
          if (custom !== undefined) return custom;
          const spec = run.args.at(-1) as string;
          const name = spec.slice(0, spec.indexOf('=='));
          const binDir = join(run.env.UV_TOOL_BIN_DIR as string);
          await mkdir(binDir, { recursive: true });
          await writeFile(join(binDir, name), '');
          return { code: 0, output: '' };
        }
        if (run.args[0] === 'view') {
          const version = options.latest?.[run.args[1] as string];
          if (version === undefined) return { code: 1, output: 'npm ERR! 404' };
          const notice =
            options.updateNotice === true &&
            !run.args.includes('--no-update-notifier')
              ? 'npm notice\nnpm notice New major version of npm available! 11.20.0 -> 12.2.3\nnpm notice\n'
              : '';
          return { code: 0, output: `${version}\n${notice}` };
        }
        const failure = options.npmInstall?.(run);
        if (failure !== undefined && failure.code !== 0) return failure;
        await npmTree(run);
        if (options.installed !== undefined) await options.installed(run);
        else await withBinString(run);
        return { code: 0, output: '' };
      },
      download() {
        options.download?.();
      },
    },
  );
  const managed = createManagedRuntimes({
    platform,
    root,
    env: { PATH: '/gateway/bin', HOME: '/home/me' },
    defaultVersions: () => ({
      npm: options.defaultVersions ?? {},
      pypi: options.pypiDefaults ?? {},
      docker: options.dockerDefaults ?? {},
    }),
    recordDefault: (registry, name, version) => {
      if (options.recordFails === true) {
        return Promise.reject(new Error('the Config is in error'));
      }
      recorded.push([registry, name, version]);
      return Promise.resolve();
    },
    log: createLogger({ write: () => {} }),
    images: {
      resolve: (repository, tag) => {
        resolves.push(`${repository}:${tag}`);
        const found = options.digests?.[`${repository}:${tag}`];
        return found === undefined
          ? Promise.reject(new Error('404'))
          : Promise.resolve(found);
      },
    },
    runtimes: TABLE,
    target: 'target' in options ? options.target : 'linux-x64',
  });
  return { platform, managed, recorded, resolves };
}

const installs = (platform: FakePlatform) =>
  platform.runs.filter((run) => run.args[0] === 'install');

const nodeBin = () => join(root, 'runtimes', 'node-1.0.0', 'bin');
const bins = (...names: string[]) =>
  names.map((name) => join(root, 'packages', name, 'node_modules', '.bin'));

/** An installation that leaves `.bin/<bin>` for the package it was asked for. */
const leaving =
  (bin: string) =>
  async (run: RunOptions): Promise<void> => {
    const binDir = join(prefixOf(run), 'node_modules', '.bin');
    await mkdir(binDir, { recursive: true });
    await writeFile(join(binDir, bin), '');
  };

const DIGEST_A = `sha256:${'a'.repeat(64)}`;
const DIGEST_B = `sha256:${'b'.repeat(64)}`;

describe('pinImage', () => {
  test('runs a tag at the digest of the Config, with no registry call', async () => {
    const { managed, resolves, recorded } = setup({
      dockerDefaults: { 'mcp/grafana:latest': DIGEST_A },
    });
    expect(await managed.pinImage('mcp/grafana')).toBe(
      `mcp/grafana@${DIGEST_A}`,
    );
    expect(resolves).toEqual([]);
    expect(recorded).toEqual([]);
  });

  test('resolves a tag once, writes the digest, and keeps the tag out of the image', async () => {
    const { managed, resolves, recorded } = setup({
      digests: {
        'ghcr.io/x/y:v2': { digest: DIGEST_B, publishedAt: undefined },
      },
    });
    expect(await managed.pinImage('ghcr.io/x/y:v2')).toBe(
      `ghcr.io/x/y@${DIGEST_B}`,
    );
    await managed.pinImage('ghcr.io/x/y:v2');
    expect(resolves).toEqual(['ghcr.io/x/y:v2']);
    expect(recorded).toEqual([['docker', 'ghcr.io/x/y:v2', DIGEST_B]]);
  });

  test('runs an image pinned by digest as written, and follows nothing', async () => {
    const { managed, resolves, recorded } = setup();
    const image = `mcp/grafana@${DIGEST_A}`;
    expect(await managed.pinImage(image)).toBe(image);
    expect(resolves).toEqual([]);
    expect(recorded).toEqual([]);
  });

  test('fails to start when the first resolution cannot be made', async () => {
    const { managed } = setup();
    expect(String(await rejection(managed.pinImage('ghost/img')))).toContain(
      'cannot resolve the digest of ghost/img:latest',
    );
  });

  test('prepare hands a docker run back as written: its image is pinned by pinImage', async () => {
    const { managed, resolves } = setup();
    const args = ['run', '-i', 'mcp/grafana', 'stdio'];
    expect(await managed.prepare('docker', args)).toEqual({
      command: 'docker',
      args,
      pathPrefix: [],
    });
    expect(resolves).toEqual([]);
  });

  test('runs a tag only the local daemon holds as written, and writes nothing', async () => {
    const { managed, platform, recorded } = setup({
      localImages: ['my-mcp:dev'],
    });
    expect(await managed.pinImage('my-mcp:dev')).toBe('my-mcp:dev');
    expect(platform.runs.map((r) => r.args)).toEqual([
      ['image', 'inspect', '--format', '{{.Id}}', 'my-mcp:dev'],
    ]);
    expect(recorded).toEqual([]);
  });

  test('fetchLatest gives the digest and the date of the tag', async () => {
    const found = { digest: DIGEST_B, publishedAt: '2026-11-01T10:00:00.000Z' };
    const { managed } = setup({ digests: { 'mcp/grafana:latest': found } });
    expect(await managed.fetchLatest('docker', 'mcp/grafana:latest')).toEqual({
      version: DIGEST_B,
      publishedAt: found.publishedAt,
    });
  });
});

describe('prepare', () => {
  test('hands back launchers it does not read, as written, with nothing downloaded', async () => {
    const { platform, managed } = setup();
    expect(await managed.prepare('docker', ['ps'])).toEqual({
      command: 'docker',
      args: ['ps'],
      pathPrefix: [],
    });
    expect(platform.downloads).toEqual([]);
    expect(platform.runs).toEqual([]);
  });

  test('runs an npx form it does not read as written, with the managed node in front of the PATH', async () => {
    const { platform, managed } = setup();
    expect(await managed.prepare('npx', ['-c', 'echo'])).toEqual({
      command: 'npx',
      args: ['-c', 'echo'],
      pathPrefix: [nodeBin()],
    });
    expect(platform.downloads).toHaveLength(1);
    expect(platform.runs.map((run) => run.command)).toEqual(['tar']);
  });

  test('downloads node once, checked against the pinned SHA-256, and unpacks it under runtimes/', async () => {
    const { platform, managed } = setup();
    const first = await managed.prepare('node', ['/clone/build/index.js']);
    const second = await managed.prepare('node', ['other.js']);
    expect(first).toEqual({
      command: join(nodeBin(), 'node'),
      args: ['/clone/build/index.js'],
      pathPrefix: [nodeBin()],
    });
    expect(second.command).toBe(first.command);
    expect(platform.downloads).toEqual([
      {
        url: 'https://example.test/node.tgz',
        sha256: 'a'.repeat(64),
        destination: join(root, 'runtimes', 'node-1.0.0', 'archive.tar.gz'),
      },
    ]);
    const tars = platform.runs.filter((run) => run.command === 'tar');
    expect(tars).toHaveLength(1);
    expect(tars[0]?.args).toContain('--strip-components=1');
    // The archive is gone once unpacked.
    expect(await readdir(join(root, 'runtimes', 'node-1.0.0'))).toEqual([
      '.umcp-installed',
    ]);
  });

  test('installs each package of an npx entry with npm install --prefix, one folder per package and version', async () => {
    const { platform, managed } = setup({
      installed: leaving('heroku-mcp-server'),
    });
    const prepared = await managed.prepare('npx', [
      '-y',
      '-p',
      '@heroku/mcp-server@1.2.13',
      '-p',
      'heroku@11.12.1',
      'heroku-mcp-server',
      '--flag',
    ]);
    const dirs = [
      join(root, 'packages', '@heroku', 'mcp-server@1.2.13'),
      join(root, 'packages', 'heroku@11.12.1'),
    ];
    expect(installs(platform).map(prefixOf)).toEqual(dirs);
    const [first] = installs(platform);
    expect(first?.args).toEqual([
      'install',
      '--prefix',
      dirs[0] as string,
      '--no-fund',
      '--no-audit',
      '--no-update-notifier',
      '@heroku/mcp-server@1.2.13',
    ]);
    expect(first?.command).toBe(join(nodeBin(), 'npm'));
    expect(first?.env.PATH).toBe(`${nodeBin()}:/gateway/bin`);
    // Spec 14.2: ~/.npm is read-only under the sandbox of the unit.
    expect(first?.env.npm_config_cache).toBe(join(root, 'cache', 'npm'));
    expect(prepared).toEqual({
      command: join(
        bins('@heroku/mcp-server@1.2.13')[0] as string,
        'heroku-mcp-server',
      ),
      args: ['--flag'],
      // The packages of the entry, in order, then the runtime.
      pathPrefix: [
        ...bins('@heroku/mcp-server@1.2.13', 'heroku@11.12.1'),
        nodeBin(),
      ],
    });
  });

  test('falls back to the executable name when no .bin holds it', async () => {
    const { managed } = setup();
    const prepared = await managed.prepare('npx', ['-p', 'a@1.0.0', 'tool']);
    expect(prepared.command).toBe('tool');
  });

  test('shares an installed package between entries and between concurrent starts', async () => {
    const { platform, managed } = setup();
    await Promise.all([
      managed.prepare('npx', ['-y', 'pkg@1.0.0']).catch(() => {}),
      managed.prepare('npx', ['pkg@1.0.0', '--other']).catch(() => {}),
    ]);
    await managed.prepare('npx', ['-p', 'pkg@1.0.0', 'x']);
    expect(installs(platform)).toHaveLength(1);
    expect(platform.downloads).toHaveLength(1);
  });

  test('reads the executable of a package named without -p from its package.json', async () => {
    const { managed } = setup({
      async installed(run) {
        const dir = join(prefixOf(run), 'node_modules', '@scope', 'pkg');
        await mkdir(dir, { recursive: true });
        await writeFile(
          join(dir, 'package.json'),
          JSON.stringify({ bin: { other: 'a.js', pkg: 'b.js' } }),
        );
        await leaving('pkg')(run);
      },
    });
    const prepared = await managed.prepare('npx', ['-y', '@scope/pkg@2.0.0']);
    expect(prepared.command).toBe(
      join(bins('@scope/pkg@2.0.0')[0] as string, 'pkg'),
    );
  });

  test('takes the only executable of a package, whatever its name', async () => {
    const { managed } = setup({
      async installed(run) {
        const dir = join(prefixOf(run), 'node_modules', 'pkg');
        await mkdir(dir, { recursive: true });
        await writeFile(
          join(dir, 'package.json'),
          JSON.stringify({ bin: { 'pkg-cli': 'a.js' } }),
        );
        await leaving('pkg-cli')(run);
      },
    });
    const prepared = await managed.prepare('npx', ['pkg@2.0.0']);
    expect(prepared.command).toEndWith('/.bin/pkg-cli');
  });

  test('refuses a package with no executable, or several and none by its name', async () => {
    const withBin = (bin: unknown) =>
      setup({
        async installed(run) {
          const dir = join(prefixOf(run), 'node_modules', 'pkg');
          await mkdir(dir, { recursive: true });
          await writeFile(join(dir, 'package.json'), JSON.stringify({ bin }));
        },
      }).managed;
    expect(
      String(await rejection(withBin(undefined).prepare('npx', ['pkg@1.0.0']))),
    ).toContain('declares no executable');
    expect(
      String(
        await rejection(
          withBin({ a: 'a.js', b: 'b.js' }).prepare('npx', ['pkg@1.0.1']),
        ),
      ),
    ).toContain('several executables');
  });

  test('resolves latest with npm view once, and writes it as the Version par défaut', async () => {
    const { platform, managed, recorded } = setup({ latest: { pkg: '3.4.5' } });
    await managed.prepare('npx', ['-y', 'pkg']);
    await managed.prepare('npx', ['-y', 'pkg@latest']);
    const views = platform.runs.filter((run) => run.args[0] === 'view');
    expect(views).toHaveLength(1);
    expect(recorded).toEqual([['npm', 'pkg', '3.4.5']]);
    expect(installs(platform).map(prefixOf)).toEqual([
      join(root, 'packages', 'pkg@3.4.5'),
    ]);
  });

  test('resolves latest when npm would announce a newer version of itself', async () => {
    const { managed, recorded } = setup({
      latest: { pkg: '3.4.5' },
      updateNotice: true,
    });
    await managed.prepare('npx', ['-y', 'pkg']);
    expect(recorded).toEqual([['npm', 'pkg', '3.4.5']]);
  });

  test('asks the registry once for two entries that start together', async () => {
    const { platform, managed, recorded } = setup({ latest: { pkg: '3.4.5' } });
    await Promise.all([
      managed.prepare('npx', ['-y', 'pkg']),
      managed.prepare('npx', ['-y', '-p', 'pkg', 'other']),
    ]);
    expect(platform.runs.filter((run) => run.args[0] === 'view')).toHaveLength(
      1,
    );
    expect(recorded).toEqual([['npm', 'pkg', '3.4.5']]);
  });

  test('writes nothing when the Config already holds the version', async () => {
    const { managed, recorded } = setup({ defaultVersions: { pkg: '3.2.2' } });
    await managed.prepare('npx', ['-y', 'pkg']);
    expect(recorded).toEqual([]);
  });

  test('a Config that cannot be written does not fail the launch, and the version holds meanwhile', async () => {
    const { platform, managed } = setup({
      latest: { pkg: '3.4.5' },
      recordFails: true,
    });
    await managed.prepare('npx', ['-y', 'pkg']);
    await managed.prepare('npx', ['-y', 'pkg']);
    expect(platform.runs.filter((run) => run.args[0] === 'view')).toHaveLength(
      1,
    );
    expect(await lsPackages()).toEqual(['pkg@3.4.5']);
  });

  test('fetchLatest asks the registry every time and writes nothing', async () => {
    const { platform, managed, recorded } = setup({ latest: { pkg: '3.4.5' } });
    expect(await managed.fetchLatest('npm', 'pkg')).toEqual({
      version: '3.4.5',
    });
    expect(await managed.fetchLatest('npm', 'pkg')).toEqual({
      version: '3.4.5',
    });
    expect(platform.runs.filter((run) => run.args[0] === 'view')).toHaveLength(
      2,
    );
    expect(recorded).toEqual([]);
    expect(
      String(await rejection(managed.fetchLatest('npm', 'ghost'))),
    ).toContain('cannot resolve the latest version of ghost');
  });

  test('follows the Version par défaut over the registry', async () => {
    const { platform, managed } = setup({
      defaultVersions: { pkg: '3.2.2' },
      latest: { pkg: '9.9.9' },
    });
    await managed.prepare('npx', ['-y', 'pkg']);
    expect(platform.runs.some((run) => run.args[0] === 'view')).toBe(false);
    expect(installs(platform).map(prefixOf)).toEqual([
      join(root, 'packages', 'pkg@3.2.2'),
    ]);
  });

  test('installs a pinned version as written, even when a default exists', async () => {
    const { platform, managed } = setup({ defaultVersions: { pkg: '3.2.2' } });
    await managed.prepare('npx', ['-y', 'pkg@1.0.0']);
    expect(installs(platform).map(prefixOf)).toEqual([
      join(root, 'packages', 'pkg@1.0.0'),
    ]);
  });

  test('fails to resolve latest when the registry cannot be reached', async () => {
    const { managed } = setup();
    expect(
      String(await rejection(managed.prepare('npx', ['-y', 'ghost']))),
    ).toContain('cannot resolve the latest version of ghost');
  });

  test('leaves no folder behind when npm fails, keeps the end of its output, and retries', async () => {
    let attempts = 0;
    const output = Array.from({ length: 80 }, (_, i) => `line ${i}`).join('\n');
    const { platform, managed } = setup({
      npmInstall: () =>
        ++attempts === 1 ? { code: 1, output } : { code: 0, output: '' },
    });
    const failure = await managed
      .prepare('npx', ['-y', 'pkg@1.0.0'])
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(InstallError);
    const error = failure as InstallError;
    expect(error.message).toContain('npm install of pkg@1.0.0 failed (1)');
    expect(error.output).toHaveLength(50);
    expect(error.output.at(-1)).toBe('line 79');
    expect(await exists(join(root, 'packages', 'pkg@1.0.0'))).toBe(false);

    await managed.prepare('npx', ['-y', 'pkg@1.0.0']);
    expect(installs(platform)).toHaveLength(2);
    expect(
      await exists(join(root, 'packages', 'pkg@1.0.0', '.umcp-installed')),
    ).toBe(true);
  });

  test('does not mark installed a folder npm left without its package.json or without the package', async () => {
    const dir = join(root, 'packages', 'pkg@1.0.0');
    for (const lost of [
      'package.json',
      join('node_modules', 'pkg', 'package.json'),
    ]) {
      const { platform, managed } = setup({
        installed: (run) => rm(join(prefixOf(run), lost)),
      });
      const failure = await rejection(
        managed.prepare('npx', ['-y', 'pkg@1.0.0']),
      );
      expect(failure).toBeInstanceOf(InstallError);
      expect(String(failure)).toContain(
        `npm install of pkg@1.0.0 left no ${lost}`,
      );
      expect(await exists(dir)).toBe(false);
      expect(installs(platform)).toHaveLength(1);
    }
  });

  test('reinstalls a folder an interrupted run left without its completion mark', async () => {
    const { platform, managed } = setup();
    const dir = join(root, 'packages', 'pkg@1.0.0');
    await mkdir(join(dir, 'node_modules'), { recursive: true });
    await writeFile(join(dir, 'node_modules', 'half'), '');
    await managed.prepare('npx', ['-y', 'pkg@1.0.0']);
    expect(installs(platform)).toHaveLength(1);
    expect(await exists(join(dir, 'node_modules', 'half'))).toBe(false);
  });

  test('does not touch the network once everything is installed', async () => {
    const first = setup();
    await first.managed.prepare('npx', ['-y', 'pkg@1.0.0']);
    // A new Gateway on the same store.
    const second = setup();
    await second.managed.prepare('npx', ['-y', 'pkg@1.0.0']);
    expect(second.platform.downloads).toEqual([]);
    expect(second.platform.runs).toEqual([]);
  });

  test('fails when the download fails, with no fallback on a node of the host', async () => {
    const { managed } = setup({
      download() {
        throw new Error('SHA-256 mismatch');
      },
    });
    const failure = await managed
      .prepare('node', ['x.js'])
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(InstallError);
    expect((failure as InstallError).message).toContain(
      'download of node 1.0.0 failed',
    );
    expect(await exists(join(root, 'runtimes', 'node-1.0.0'))).toBe(false);
  });

  test('fails when the archive does not unpack', async () => {
    const { managed } = setup({
      tar: () => ({ code: 2, output: 'tar: bad\n' }),
    });
    const failure = await managed
      .prepare('node', ['x.js'])
      .catch((error: unknown) => error);
    expect((failure as InstallError).output).toEqual(['tar: bad']);
  });

  test('fails on a machine no runtime is built for', async () => {
    const { platform, managed } = setup({ target: undefined });
    expect(
      String(await rejection(managed.prepare('node', ['x.js']))),
    ).toContain('no node 1.0.0 build');
    expect(platform.downloads).toEqual([]);
  });
});

const uvDir = () => join(root, 'runtimes', 'uv-2.0.0');
const venv = (name: string) => join(root, 'packages', 'pypi', name);

describe('prepare, uvx', () => {
  test('downloads uv once, checked against its SHA-256, and installs each package into a venv of its own', async () => {
    const { platform, managed } = setup();
    const prepared = await managed.prepare('uvx', [
      '--from',
      'mcp-thing==1.2.3',
      '--with',
      'Helper_Tool@2.0.0',
      'mcp-thing',
      '--flag',
    ]);
    expect(platform.downloads).toEqual([
      {
        url: 'https://example.test/uv.tgz',
        sha256: 'b'.repeat(64),
        destination: join(uvDir(), 'archive.tar.gz'),
      },
    ]);
    const uvRuns = platform.runs.filter((run) => run.command.endsWith('/uv'));
    expect(uvRuns.map((run) => [run.command, ...run.args])).toEqual([
      [join(uvDir(), 'uv'), 'tool', 'install', 'mcp-thing==1.2.3'],
      [join(uvDir(), 'uv'), 'tool', 'install', 'helper-tool==2.0.0'],
    ]);
    expect(uvRuns[0]?.env).toMatchObject({
      UV_TOOL_DIR: join(venv('mcp-thing@1.2.3'), 'tool'),
      UV_TOOL_BIN_DIR: join(venv('mcp-thing@1.2.3'), 'bin'),
      UV_PYTHON_INSTALL_DIR: join(root, 'python'),
      UV_CACHE_DIR: join(root, 'cache', 'uv'),
    });
    expect(prepared).toEqual({
      command: join(venv('mcp-thing@1.2.3'), 'bin', 'mcp-thing'),
      args: ['--flag'],
      pathPrefix: [
        join(venv('mcp-thing@1.2.3'), 'bin'),
        join(venv('helper-tool@2.0.0'), 'bin'),
        uvDir(),
      ],
    });
  });

  test('runs the package named by uvx as its own executable, and reads uv tool run the same way', async () => {
    const { platform, managed } = setup();
    const first = await managed.prepare('uvx', ['mcp-thing@1.2.3', 'x']);
    const second = await managed.prepare('uv', [
      'tool',
      'run',
      'mcp-thing==1.2.3',
      'x',
    ]);
    expect(second).toEqual(first);
    expect(first.args).toEqual(['x']);
    // The venv is shared: one install for both entries.
    expect(
      platform.runs.filter((run) => run.args[1] === 'install'),
    ).toHaveLength(1);
  });

  test('keeps a venv per version', async () => {
    const { managed } = setup();
    await managed.prepare('uvx', ['mcp-thing@1.0.0']);
    await managed.prepare('uvx', ['mcp-thing@2.0.0']);
    expect((await readdir(join(root, 'packages', 'pypi'))).sort()).toEqual([
      'mcp-thing@1.0.0',
      'mcp-thing@2.0.0',
    ]);
  });

  test('resolves latest with uv once, and writes it as the Version par défaut under pypi', async () => {
    const { platform, managed, recorded } = setup({
      pypiLatest: { 'mcp-thing': '3.1.0' },
    });
    const prepared = await managed.prepare('uvx', ['mcp-thing']);
    await managed.prepare('uvx', ['mcp-thing@latest']);
    expect(prepared.command).toBe(
      join(venv('mcp-thing@3.1.0'), 'bin', 'mcp-thing'),
    );
    expect(
      platform.runs.filter((run) => run.args[1] === 'compile'),
    ).toHaveLength(1);
    expect(recorded).toEqual([['pypi', 'mcp-thing', '3.1.0']]);
    expect(await readdir(root)).not.toContain('.resolve-mcp-thing.in');
  });

  test('fetchLatest asks uv for a PyPI package every time and writes nothing', async () => {
    const { platform, managed, recorded } = setup({
      pypiLatest: { 'mcp-thing': '3.1.0' },
    });
    expect(await managed.fetchLatest('pypi', 'mcp-thing')).toEqual({
      version: '3.1.0',
    });
    expect(await managed.fetchLatest('pypi', 'mcp-thing')).toEqual({
      version: '3.1.0',
    });
    expect(
      platform.runs.filter((run) => run.args[1] === 'compile'),
    ).toHaveLength(2);
    expect(platform.runs.some((run) => run.args[0] === 'view')).toBe(false);
    expect(recorded).toEqual([]);
    expect(
      String(await rejection(managed.fetchLatest('pypi', 'ghost'))),
    ).toContain('cannot resolve the latest version of ghost');
  });

  test('follows the Version par défaut under pypi, by normalised name', async () => {
    const { platform, managed } = setup({
      pypiDefaults: { 'my-pkg': '4.0.0' },
    });
    const prepared = await managed.prepare('uvx', [
      '--from',
      'My_Pkg',
      'my-pkg',
    ]);
    expect(prepared.command).toBe(join(venv('my-pkg@4.0.0'), 'bin', 'my-pkg'));
    expect(platform.runs.filter((run) => run.args[1] === 'compile')).toEqual(
      [],
    );
  });

  test('fails when latest cannot be resolved', async () => {
    const { managed } = setup();
    const failure = await rejection(managed.prepare('uvx', ['nope']));
    expect(failure).toBeInstanceOf(InstallError);
    expect((failure as InstallError).message).toContain(
      'cannot resolve the latest version of nope',
    );
  });

  test('a failed uv install leaves no folder and reports the end of uv output', async () => {
    const { managed } = setup({
      uvInstall: async () => ({ code: 2, output: 'error: no matching\n' }),
    });
    const failure = await rejection(managed.prepare('uvx', ['pkg@1.0.0']));
    expect((failure as InstallError).message).toContain(
      'uv tool install of pkg==1.0.0 failed (2)',
    );
    expect((failure as InstallError).output).toEqual(['error: no matching']);
    expect(await exists(venv('pkg@1.0.0'))).toBe(false);
  });

  test('fails when the package leaves no executable of that name', async () => {
    const { managed } = setup();
    const failure = await rejection(
      managed.prepare('uvx', ['--from', 'pkg@1.0.0', 'other-bin']),
    );
    expect(String(failure)).toContain('no executable named other-bin');
  });

  test('runs a uvx form it does not read as written, with the managed uv in front of the PATH', async () => {
    const { platform, managed } = setup();
    expect(await managed.prepare('uvx', ['--python', '3.12', 'pkg'])).toEqual({
      command: 'uvx',
      args: ['--python', '3.12', 'pkg'],
      pathPrefix: [uvDir()],
    });
    expect(
      await managed.prepare('uv', ['tool', 'run', '--python', '3.12', 'pkg']),
    ).toEqual({
      command: 'uv',
      args: ['tool', 'run', '--python', '3.12', 'pkg'],
      pathPrefix: [uvDir()],
    });
    expect(platform.downloads).toHaveLength(1);
    expect(platform.runs.map((run) => run.command)).toEqual(['tar']);
  });
});

const configOf = (
  servers: { command: string; args: string[] }[],
  npm: Record<string, string> = {},
  pypi: Record<string, string> = {},
): ParsedConfig => ({
  ...EMPTY_PARSED,
  defaultVersions: { npm, pypi, docker: {} },
  servers: servers.map((server, index) => ({
    name: `s${index}`,
    env: {},
    startupTimeoutMs: 1,
    callTimeoutMs: 1,
    idleTimeoutMs: 'never' as const,
    ...server,
  })),
});

const lsPackages = async () => {
  const found: string[] = [];
  for (const entry of await readdir(join(root, 'packages')).catch(() => [])) {
    if (!entry.startsWith('@')) found.push(entry);
    else {
      for (const child of await readdir(join(root, 'packages', entry))) {
        found.push(`${entry}/${child}`);
      }
    }
  }
  return found.sort();
};

describe('sweep', () => {
  test('deletes the packages and runtimes that no entry targets, and keeps the others', async () => {
    const { managed } = setup();
    const kept = { command: 'npx', args: ['-y', 'keep@1.0.0'] };
    await managed.prepare(kept.command, kept.args);
    await managed.prepare('npx', ['-y', '-p', '@s/gone@1.0.0', 'x']);
    await managed.prepare('npx', ['-y', 'keep@0.9.0']);
    await mkdir(join(root, 'runtimes', 'node-0.0.1'), { recursive: true });
    await mkdir(join(root, 'runtimes', 'uv-2.0.0'), { recursive: true });

    await managed.sweep(configOf([kept]));

    expect(await lsPackages()).toEqual(['keep@1.0.0']);
    expect(await readdir(join(root, 'runtimes'))).toEqual(['node-1.0.0']);
  });

  test('deletes every runtime when no entry needs one, and keeps uv for a uvx entry', async () => {
    const { managed } = setup();
    await managed.prepare('node', ['x.js']);
    await mkdir(join(root, 'runtimes', 'uv-2.0.0'), { recursive: true });

    await managed.sweep(configOf([{ command: 'uvx', args: ['tool'] }]));
    expect(await readdir(join(root, 'runtimes'))).toEqual(['uv-2.0.0']);

    await managed.sweep(configOf([]));
    expect(await readdir(join(root, 'runtimes'))).toEqual([]);
  });

  test('keeps the packages and the node of a disabled entry, for its re-enabling needs no network', async () => {
    const { managed } = setup();
    const mongo = { command: 'npx', args: ['-y', 'mongodb-mcp-server@3.2.2'] };
    await managed.prepare(mongo.command, mongo.args);
    await managed.sweep({
      ...configOf([]),
      entries: [{ name: 'mongo', state: 'disabled', secrets: [], ...mongo }],
    });
    expect(await lsPackages()).toEqual(['mongodb-mcp-server@3.2.2']);
    expect(await readdir(join(root, 'runtimes'))).toEqual(['node-1.0.0']);
  });

  test('keeps the runtime an npx or uvx form it does not read runs with', async () => {
    const { managed } = setup();
    await managed.prepare('npx', ['-c', 'echo']);
    await managed.prepare('uvx', ['--python', '3.12', 'pkg']);
    await managed.sweep(
      configOf([
        { command: 'npx', args: ['-c', 'echo'] },
        { command: 'uvx', args: ['--python', '3.12', 'pkg'] },
      ]),
    );
    expect((await readdir(join(root, 'runtimes'))).sort()).toEqual([
      'node-1.0.0',
      'uv-2.0.0',
    ]);
  });

  test('keeps the node of an entry written "node"', async () => {
    const { managed } = setup();
    await managed.prepare('node', ['x.js']);
    await managed.sweep(configOf([{ command: 'node', args: ['x.js'] }]));
    expect(await readdir(join(root, 'runtimes'))).toEqual(['node-1.0.0']);
  });

  test('follows the Version par défaut: the old version goes, the new one stays', async () => {
    const { managed } = setup();
    await managed.prepare('npx', ['pkg@3.2.2']);
    await managed.prepare('npx', ['pkg@3.3.0']);
    await managed.sweep(
      configOf([{ command: 'npx', args: ['-y', 'pkg'] }], { pkg: '3.3.0' }),
    );
    expect(await lsPackages()).toEqual(['pkg@3.3.0']);
  });

  test('keeps every version of a package that follows a latest nobody resolved yet', async () => {
    const { managed } = setup();
    await managed.prepare('npx', ['pkg@3.2.2']);
    await managed.sweep(configOf([{ command: 'npx', args: ['-y', 'pkg'] }]));
    expect(await lsPackages()).toEqual(['pkg@3.2.2']);
  });

  test('keeps what npm view resolved for a latest entry', async () => {
    const { managed } = setup({ latest: { pkg: '4.0.0' } });
    await managed.prepare('npx', ['-y', 'pkg']);
    await managed.prepare('npx', ['pkg@3.0.0']);
    await managed.sweep(configOf([{ command: 'npx', args: ['-y', 'pkg'] }]));
    expect(await lsPackages()).toEqual(['pkg@4.0.0']);
  });

  test('removes an emptied scope folder, and does nothing when the store does not exist', async () => {
    const { managed } = setup();
    await managed.sweep(configOf([]));
    await managed.prepare('npx', ['@s/gone@1.0.0']);
    await managed.sweep(configOf([]));
    expect(await readdir(join(root, 'packages'))).toEqual([]);
  });

  test('does not delete a folder that is being installed', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { managed } = setup({ installed: () => gate });
    const preparing = managed.prepare('npx', ['-p', 'pkg@1.0.0', 'x']);
    // Wait for node, then for the install to be under way.
    for (
      let i = 0;
      i < 50 && !(await exists(join(root, 'packages', 'pkg@1.0.0')));
      i++
    ) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await managed.sweep(configOf([]));
    release();
    await preparing;
    expect(
      await exists(join(root, 'packages', 'pkg@1.0.0', '.umcp-installed')),
    ).toBe(true);
  });

  test('never rejects', async () => {
    const { managed } = setup();
    await writeFile(join(root, 'packages'), 'not a directory');
    expect(await rejection(managed.sweep(configOf([])))).toBeUndefined();
    expect(dirname(root)).toBeString();
  });
});

describe('sweep, pypi', () => {
  const pypiConfig = (
    args: string[],
    pypi: Record<string, string> = {},
  ): ParsedConfig => configOf([{ command: 'uvx', args }], {}, pypi);

  test('deletes the venvs no entry targets and keeps uv for the ones that stay', async () => {
    const { managed } = setup();
    await managed.prepare('uvx', ['keep@1.0.0']);
    await managed.prepare('uvx', ['keep@0.9.0']);
    await managed.prepare('uvx', ['--from', 'gone@1.0.0', 'gone']);
    await managed.sweep(pypiConfig(['keep@1.0.0']));
    expect((await readdir(join(root, 'packages', 'pypi'))).sort()).toEqual([
      'keep@1.0.0',
    ]);
    expect(await readdir(join(root, 'runtimes'))).toEqual(['uv-2.0.0']);
  });

  test('follows the Version par défaut, and keeps every version while latest is unresolved', async () => {
    const { managed } = setup();
    await managed.prepare('uvx', ['pkg@1.0.0']);
    await managed.prepare('uvx', ['pkg@2.0.0']);
    await managed.sweep(pypiConfig(['pkg']));
    expect((await readdir(join(root, 'packages', 'pypi'))).sort()).toEqual([
      'pkg@1.0.0',
      'pkg@2.0.0',
    ]);
    await managed.sweep(pypiConfig(['pkg'], { pkg: '2.0.0' }));
    expect((await readdir(join(root, 'packages', 'pypi'))).sort()).toEqual([
      'pkg@2.0.0',
    ]);
  });

  test('keeps what uv resolved for a latest entry', async () => {
    const { managed } = setup({ pypiLatest: { pkg: '4.0.0' } });
    await managed.prepare('uvx', ['pkg']);
    await managed.prepare('uvx', ['pkg@3.0.0']);
    await managed.sweep(pypiConfig(['pkg']));
    expect(await readdir(join(root, 'packages', 'pypi'))).toEqual([
      'pkg@4.0.0',
    ]);
  });

  test('leaves npm and pypi packages of the same name apart', async () => {
    const { managed } = setup();
    await managed.prepare('npx', ['pkg@1.0.0']);
    await managed.prepare('uvx', ['pkg@1.0.0']);
    await managed.sweep(configOf([{ command: 'uvx', args: ['pkg@1.0.0'] }]));
    expect(await lsPackages()).toEqual(['pypi']);
    expect((await readdir(join(root, 'packages', 'pypi'))).sort()).toEqual([
      'pkg@1.0.0',
    ]);
  });
});
