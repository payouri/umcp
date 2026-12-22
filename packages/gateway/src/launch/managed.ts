import {
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import {
  type DefaultVersions,
  isExactVersion,
  NpmPackageJsonSchema,
  type RegistrySchema,
} from '@umcp/contracts';
import type { Platform } from '@umcp/platform';
import type { z } from 'zod';
import type { ParsedConfig } from '../config/parse.ts';
import type { Logger } from '../log/logger.ts';
import type { ImageRegistry } from './image-registry.ts';
import {
  type LaunchPlan,
  type NpmPackage,
  normalizePypiName,
  type PypiPackage,
  parseImage,
  pinnedImage,
  planLaunch,
} from './plan.ts';
import {
  RUNTIMES,
  type RuntimeName,
  type RuntimeTable,
  runtimeDirName,
  runtimeTarget,
} from './runtimes.ts';

type Registry = z.infer<typeof RegistrySchema>;
type Package = NpmPackage | PypiPackage;
/** The registries whose packages the Gateway installs: an image is only pinned. */
type InstalledRegistry = 'npm' | 'pypi';

/** What a registry calls the latest of a package, and when it published it. */
export interface Latest {
  version: string;
  /** ISO date, when the registry gives one. */
  publishedAt?: string | undefined;
}

/** Written last in a folder: a folder without it is an installation that did not end. */
const DONE = '.umcp-installed';
/** Under `packages/`: the venvs of PyPI packages. An npm folder always has `@version` in its name. */
const PYPI_DIR = 'pypi';
/** First resolutions keep PyPI and image names under a prefix, npm names as they are. */
const PYPI_KEY = 'pypi:';
const DOCKER_KEY = 'docker:';
/** The lines of npm's output that stand in for the end of stderr. */
const OUTPUT_LINES = 50;

/** A download or an installation that failed: a failure to start (spec section 8.7). */
export class InstallError extends Error {
  constructor(
    message: string,
    /** The end of the output of the command, unmasked: the caller masks it. */
    readonly output: string[],
  ) {
    super(message);
  }
}

/** What an entry runs once its runtimes and packages are in place. */
export interface Prepared {
  command: string;
  args: string[];
  /** In front of the `PATH` of the server, first entry first. */
  pathPrefix: string[];
}

export interface ManagedRuntimes {
  /**
   * Installs what `command` and `args` need, if the store lacks it, and says
   * what to spawn. Rejects with an `InstallError` when that fails. A launcher
   * the Gateway does not read comes back as written.
   */
  prepare(command: string, args: readonly string[]): Promise<Prepared>;
  /**
   * The image a `docker run` runs: one that follows a tag at its digest (the
   * one in the Config, or the first resolution of the tag, which is then
   * written there), one already pinned by digest as written, and so is a tag
   * no registry resolves but the local daemon holds. Rejects with an
   * `InstallError` when the first resolution cannot be made.
   */
  pinImage(image: string): Promise<string>;
  /**
   * What the registry calls the latest version of a package, asked now.
   * Rejects with an `InstallError` when it cannot be read.
   */
  fetchLatest(registry: Registry, name: string): Promise<Latest>;
  /**
   * Deletes the packages and runtimes that no entry of `config` targets, a
   * disabled one included. Never rejects: a failure is logged.
   */
  sweep(config: ParsedConfig): Promise<void>;
}

export interface ManagedRuntimesDeps {
  platform: Platform;
  /** `$XDG_DATA_HOME/universal-mcp`: `packages/` and `runtimes/` live in it. */
  root: string;
  /** What the install commands get: the environment of the servers. */
  env: Readonly<Record<string, string>>;
  /** The Version par défaut of each package, read when an entry says `latest`. */
  defaultVersions(): Required<DefaultVersions>;
  /**
   * Writes the Version par défaut that a first resolution of `latest` found,
   * into the Config. A rejection is logged: the launch goes on with the version.
   */
  recordDefault(
    registry: Registry,
    name: string,
    version: string,
  ): Promise<void>;
  log: Logger;
  /** Where image tags are resolved to digests. The composition root builds it. */
  images: ImageRegistry;
  /** The table of this release. Tests pass their own. */
  runtimes?: RuntimeTable;
  /** `linux-x64` and the like. Tests pass their own. */
  target?: string | undefined;
}

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

const lines = (output: string) =>
  output
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line !== '')
    .slice(-OUTPUT_LINES);

const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

const joinPath = (prefix: readonly string[], rest: string | undefined) =>
  [...prefix, rest]
    .filter((part) => part !== undefined && part !== '')
    .join(':');

/** The key of a package in the first resolutions: npm and PyPI names may clash. */
const keyOf = (registry: Registry, name: string) =>
  registry === 'pypi'
    ? `${PYPI_KEY}${name}`
    : registry === 'docker'
      ? `${DOCKER_KEY}${name}`
      : name;

/** The managed runtime an entry runs with, or `undefined` for none. */
function runtimeOf(plan: LaunchPlan, command: string): RuntimeName | undefined {
  if (plan.kind === 'node' || plan.kind === 'npm') return 'node';
  if (plan.kind === 'pypi') return 'uv';
  if (plan.kind === 'wrapper') return command === 'npx' ? 'node' : 'uv';
  return undefined;
}

/** Where the executables of an unpacked runtime are. */
const runtimeBin = (name: RuntimeName, dir: string) =>
  name === 'node' ? join(dir, 'bin') : dir;

/** How one registry places, resolves and installs its packages. */
interface RegistryStore {
  registry: InstalledRegistry;
  dirOf(pkg: Package, version: string): string;
  /** Where the executables of the package installed in `dir` are. */
  binDir(dir: string): string;
  resolveLatest(name: string, runtimeDir: string): Promise<string>;
  install(
    pkg: Package,
    version: string,
    dir: string,
    runtimeDir: string,
  ): Promise<void>;
}

export function createManagedRuntimes(
  deps: ManagedRuntimesDeps,
): ManagedRuntimes {
  const { platform, log } = deps;
  const table = deps.runtimes ?? RUNTIMES;
  const target = 'target' in deps ? deps.target : runtimeTarget();
  const packagesDir = join(deps.root, 'packages');
  const runtimesDir = join(deps.root, 'runtimes');
  const { images } = deps;

  /** Folders being installed: two entries that share a package wait for one install. */
  const inflight = new Map<string, Promise<void>>();
  /**
   * What `latest` resolved to, until the Config in service holds the line that
   * `recordDefault` wrote: the reload of the file comes a moment after the write.
   */
  const resolved = new Map<string, string>();
  const latestPending = new Map<string, Promise<string>>();

  /**
   * The version a package runs at: the one written, or the Version par défaut
   * that `defaults` or a first resolution gave. `undefined` while nobody
   * resolved its `latest`.
   */
  function versionOf(
    registry: Registry,
    pkg: { name: string; version: string },
    defaults: Required<DefaultVersions> = deps.defaultVersions(),
  ): string | undefined {
    if (pkg.version !== 'latest') return pkg.version;
    const key = keyOf(registry, pkg.name);
    const held = defaults[registry][pkg.name];
    if (held !== undefined) {
      resolved.delete(key);
      return held;
    }
    return resolved.get(key);
  }

  /** Writes a first resolution into the Config; a failure only logs. */
  async function record(
    registry: Registry,
    name: string,
    version: string,
  ): Promise<void> {
    try {
      await deps.recordDefault(registry, name, version);
    } catch (error) {
      log.warn('launch.default_version_unwritten', {
        registry,
        package: name,
        message: messageOf(error),
      });
    }
  }

  /** Runs `install` into `dir` unless an earlier run finished it. */
  function ensure(dir: string, install: () => Promise<void>): Promise<void> {
    const running = inflight.get(dir);
    if (running !== undefined) return running;
    const job = (async () => {
      if (await exists(join(dir, DONE))) return;
      // What an interrupted run left would be mixed into this one.
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      try {
        await install();
        await writeFile(join(dir, DONE), '');
      } catch (error) {
        await rm(dir, { recursive: true, force: true }).catch(() => {});
        throw error;
      }
    })().finally(() => inflight.delete(dir));
    inflight.set(dir, job);
    return job;
  }

  /** Where uv keeps the Python it installs for a package that needs one. */
  const pythonDir = join(deps.root, 'python');
  /**
   * The npm and uv caches of the installs. Under the sandbox of the unit, the
   * home is read-only outside the data dir (spec section 14.2).
   */
  const cacheDir = join(deps.root, 'cache');

  const uvEnv = (uvDir: string, dir: string): Record<string, string> => ({
    ...deps.env,
    PATH: joinPath([uvDir], deps.env.PATH),
    // The venv of a package and its executables stay in the package folder.
    UV_TOOL_DIR: join(dir, 'tool'),
    UV_TOOL_BIN_DIR: join(dir, 'bin'),
    UV_PYTHON_INSTALL_DIR: pythonDir,
    UV_CACHE_DIR: join(cacheDir, 'uv'),
    UV_NO_PROGRESS: '1',
  });

  const runEnv = (nodeDir: string): Record<string, string> => ({
    ...deps.env,
    PATH: joinPath([join(nodeDir, 'bin')], deps.env.PATH),
    npm_config_cache: join(cacheDir, 'npm'),
  });

  async function ensureRuntime(name: RuntimeName): Promise<string> {
    const release = table[name];
    const archive = target === undefined ? undefined : release.archives[target];
    if (archive === undefined) {
      throw new InstallError(
        `no ${name} ${release.version} build for ${process.platform}-${process.arch}`,
        [],
      );
    }
    const dir = join(runtimesDir, runtimeDirName(name, table));
    await ensure(dir, async () => {
      const file = join(dir, 'archive.tar.gz');
      try {
        await platform.download({
          url: archive.url,
          sha256: archive.sha256,
          destination: file,
        });
      } catch (error) {
        throw new InstallError(
          `download of ${name} ${release.version} failed: ${messageOf(error)}`,
          [messageOf(error)],
        );
      }
      const result = await platform.run({
        command: 'tar',
        args: ['-xzf', file, '-C', dir, '--strip-components=1'],
        env: { PATH: deps.env.PATH ?? '/usr/bin:/bin' },
      });
      await rm(file, { force: true });
      if (result.code !== 0) {
        throw new InstallError(
          `extraction of ${name} ${release.version} failed (${result.code ?? 'no exit code'})`,
          lines(result.output),
        );
      }
      log.info('launch.runtime_installed', {
        runtime: name,
        version: release.version,
      });
    });
    return dir;
  }

  async function viewLatest(name: string, nodeDir: string): Promise<string> {
    const result = await platform.run({
      command: join(nodeDir, 'bin', 'npm'),
      // A fresh npm cache prints its update notice after the answer, which
      // would be read as the last line.
      args: ['view', name, 'version', '--no-update-notifier'],
      env: runEnv(nodeDir),
    });
    const version = lines(result.output).at(-1)?.trim() ?? '';
    if (result.code !== 0 || !isExactVersion(version, 'npm')) {
      throw new InstallError(
        `cannot resolve the latest version of ${name}`,
        lines(result.output),
      );
    }
    return version;
  }

  // The daily check and a first launch can ask for the same package at once.
  let compiles = 0;
  async function resolvePypiLatest(
    name: string,
    uvDir: string,
  ): Promise<string> {
    await mkdir(deps.root, { recursive: true });
    const input = join(deps.root, `.resolve-${name}-${compiles++}.in`);
    await writeFile(input, `${name}\n`);
    let result: Awaited<ReturnType<typeof platform.run>>;
    try {
      result = await platform.run({
        command: join(uvDir, 'uv'),
        args: [
          'pip',
          'compile',
          input,
          '--quiet',
          '--no-header',
          '--no-annotate',
        ],
        env: uvEnv(uvDir, deps.root),
      });
    } finally {
      await rm(input, { force: true });
    }
    let version = '';
    for (const line of lines(result.output)) {
      const at = line.indexOf('==');
      if (at !== -1 && normalizePypiName(line.slice(0, at)) === name) {
        version = line.slice(at + 2).split(/[\s;]/)[0] ?? '';
      }
    }
    if (result.code !== 0 || !isExactVersion(version, 'pypi')) {
      throw new InstallError(
        `cannot resolve the latest version of ${name}`,
        lines(result.output),
      );
    }
    return version;
  }

  /** `uv tool install` makes the venv of the package, with a managed Python if it needs one. */
  async function installPypiPackage(
    pkg: Package,
    version: string,
    dir: string,
    uvDir: string,
  ): Promise<void> {
    const result = await platform.run({
      command: join(uvDir, 'uv'),
      args: ['tool', 'install', `${pkg.name}==${version}`],
      env: uvEnv(uvDir, dir),
      cwd: dir,
    });
    if (result.code !== 0) {
      throw new InstallError(
        `uv tool install of ${pkg.name}==${version} failed (${result.code ?? 'no exit code'})`,
        lines(result.output),
      );
    }
    log.info('launch.package_installed', { package: pkg.name, version });
  }

  /** `name` is the `image:tag` of `defaultVersions.docker`. */
  async function resolveImage(name: string): Promise<Latest> {
    const { repository, tag } = parseImage(name);
    try {
      const found = await images.resolve(repository, tag);
      return { version: found.digest, publishedAt: found.publishedAt };
    } catch (error) {
      throw new InstallError(
        `cannot resolve the digest of ${name}: ${messageOf(error)}`,
        [],
      );
    }
  }

  async function fetchLatest(
    registry: Registry,
    name: string,
  ): Promise<Latest> {
    if (registry === 'docker') return resolveImage(name);
    return {
      version:
        registry === 'pypi'
          ? await resolvePypiLatest(name, await ensureRuntime('uv'))
          : await viewLatest(name, await ensureRuntime('node')),
    };
  }

  async function installPackage(
    pkg: Package,
    version: string,
    dir: string,
    nodeDir: string,
  ): Promise<void> {
    const result = await platform.run({
      command: join(nodeDir, 'bin', 'npm'),
      args: [
        'install',
        '--prefix',
        dir,
        '--no-fund',
        '--no-audit',
        '--no-update-notifier',
        `${pkg.name}@${version}`,
      ],
      env: runEnv(nodeDir),
      cwd: dir,
    });
    if (result.code !== 0) {
      throw new InstallError(
        `npm install of ${pkg.name}@${version} failed (${result.code ?? 'no exit code'})`,
        lines(result.output),
      );
    }
    // A folder marked installed is never read again: one that lacks these
    // would fail every launch until someone deletes it by hand.
    for (const path of [
      'package.json',
      join('node_modules', pkg.name, 'package.json'),
    ]) {
      if (!(await exists(join(dir, path)))) {
        throw new InstallError(
          `npm install of ${pkg.name}@${version} left no ${path}`,
          lines(result.output),
        );
      }
    }
    log.info('launch.package_installed', { package: pkg.name, version });
  }

  /** The executable of a package named without `-p`, from its `bin`. */
  async function binOf(name: string, dir: string): Promise<string> {
    let bin: unknown;
    try {
      const text = await readFile(
        join(dir, 'node_modules', name, 'package.json'),
        'utf8',
      );
      bin = NpmPackageJsonSchema.safeParse(JSON.parse(text)).data?.bin;
    } catch {
      bin = undefined;
    }
    const unscoped = name.split('/').at(-1) ?? name;
    if (typeof bin === 'string') return unscoped;
    if (typeof bin === 'object' && bin !== null) {
      const names = Object.keys(bin);
      if (names.includes(unscoped)) return unscoped;
      if (names.length === 1) return names[0] as string;
      throw new InstallError(
        `${name} has several executables and none is named ${unscoped}: name the one to run after -p`,
        [],
      );
    }
    throw new InstallError(`${name} declares no executable`, []);
  }

  const stores: Readonly<Record<InstalledRegistry, RegistryStore>> = {
    npm: {
      registry: 'npm',
      dirOf: (pkg, version) => join(packagesDir, `${pkg.name}@${version}`),
      binDir: (dir) => join(dir, 'node_modules', '.bin'),
      resolveLatest: viewLatest,
      install: installPackage,
    },
    pypi: {
      registry: 'pypi',
      dirOf: (pkg, version) =>
        join(packagesDir, PYPI_DIR, `${pkg.name}@${version}`),
      binDir: (dir) => join(dir, 'bin'),
      resolveLatest: resolvePypiLatest,
      install: installPypiPackage,
    },
  };

  async function resolveVersion(
    registry: Registry,
    pkg: { name: string; version: string },
    resolveLatest: () => Promise<string>,
  ): Promise<string> {
    const known = versionOf(registry, pkg);
    if (known !== undefined) return known;
    const key = keyOf(registry, pkg.name);
    let pending = latestPending.get(key);
    if (pending === undefined) {
      pending = (async () => {
        const version = await resolveLatest();
        resolved.set(key, version);
        await record(registry, pkg.name, version);
        return version;
      })().finally(() => latestPending.delete(key));
      latestPending.set(key, pending);
    }
    return pending;
  }

  /** Installs the packages of an entry, in its order, and gives their folders. */
  async function installAll(
    store: RegistryStore,
    packages: readonly Package[],
    runtimeDir: string,
  ): Promise<string[]> {
    // One after the other: npm shares a cache that it locks.
    const dirs: string[] = [];
    for (const pkg of packages) {
      const version = await resolveVersion(store.registry, pkg, () =>
        store.resolveLatest(pkg.name, runtimeDir),
      );
      const dir = store.dirOf(pkg, version);
      await ensure(dir, () => store.install(pkg, version, dir, runtimeDir));
      dirs.push(dir);
    }
    return dirs;
  }

  async function findBin(
    binDirs: readonly string[],
    bin: string,
  ): Promise<string | undefined> {
    for (const binDir of binDirs) {
      if (await exists(join(binDir, bin))) return join(binDir, bin);
    }
    return undefined;
  }

  /** Whether the local daemon holds `image`: one built here was never pushed. */
  async function isLocalImage(image: string): Promise<boolean> {
    const result = await platform.run({
      command: 'docker',
      args: ['image', 'inspect', '--format', '{{.Id}}', image],
      env: { ...deps.env },
    });
    return result.code === 0;
  }

  /**
   * A tag no registry can resolve but the local daemon holds
   * (`docker build -t foo:dev`) runs as written: it has no digest to pin to.
   */
  async function pinImage(image: string): Promise<string> {
    const ref = parseImage(image);
    if (ref.digest !== undefined) return image;
    let version: string;
    try {
      version = await resolveVersion(
        'docker',
        { name: ref.key, version: 'latest' },
        async () => (await resolveImage(ref.key)).version,
      );
    } catch (error) {
      if (!(await isLocalImage(ref.key))) throw error;
      log.warn('launch.image_local', {
        image: ref.key,
        message: messageOf(error),
      });
      return image;
    }
    return pinnedImage(image, version);
  }

  async function prepare(
    command: string,
    args: readonly string[],
  ): Promise<Prepared> {
    const plan = planLaunch(command, args);
    const runtime = runtimeOf(plan, command);
    if (runtime === undefined) {
      return { command, args: [...args], pathPrefix: [] };
    }
    const runtimeDir = await ensureRuntime(runtime);
    const runtimePath = runtimeBin(runtime, runtimeDir);
    if (plan.kind === 'node') {
      return {
        command: join(runtimePath, 'node'),
        args: [...args],
        pathPrefix: [runtimePath],
      };
    }
    if (plan.kind !== 'npm' && plan.kind !== 'pypi') {
      return { command, args: [...args], pathPrefix: [runtimePath] };
    }

    const store = stores[plan.kind];
    const dirs = await installAll(store, plan.packages, runtimeDir);
    const binDirs = dirs.map((dir) => store.binDir(dir));
    const pathPrefix = [...binDirs, runtimePath];
    if (plan.kind === 'pypi') {
      const found = await findBin(binDirs, plan.bin);
      if (found === undefined) {
        throw new InstallError(
          `no executable named ${plan.bin} in ${plan.packages.map((pkg) => pkg.name).join(', ')}`,
          [],
        );
      }
      return { command: found, args: plan.args, pathPrefix };
    }
    const first = plan.packages[0];
    const firstDir = dirs[0];
    const bin =
      plan.bin ??
      (first === undefined || firstDir === undefined
        ? command
        : await binOf(first.name, firstDir));
    return {
      command: (await findBin(binDirs, bin)) ?? bin,
      args: plan.args,
      pathPrefix,
    };
  }

  /** `dir` is a package folder: its name is `<name>@<version>`. */
  const nameOfDir = (path: string, scope: string | undefined) => {
    const base = path.slice(path.lastIndexOf('/') + 1);
    const at = base.lastIndexOf('@');
    const name = at > 0 ? base.slice(0, at) : base;
    return scope === undefined ? name : `${scope}/${name}`;
  };

  async function children(dir: string): Promise<string[]> {
    try {
      return await readdir(dir);
    } catch {
      return [];
    }
  }

  async function doSweep(config: ParsedConfig): Promise<void> {
    const keep = new Set<string>();
    /** Packages that follow a `latest` nobody has resolved yet: every version stays. */
    const unresolved = new Set<string>();
    const wanted = new Set<string>();
    const targeting = [
      ...config.servers,
      ...config.entries.filter((entry) => entry.state === 'disabled'),
    ];
    for (const { command, args } of targeting) {
      const plan = planLaunch(command, args);
      const runtime = runtimeOf(plan, command);
      if (runtime !== undefined) wanted.add(runtimeDirName(runtime, table));
      if (plan.kind !== 'npm' && plan.kind !== 'pypi') continue;
      const store = stores[plan.kind];
      for (const pkg of plan.packages) {
        const version = versionOf(store.registry, pkg, config.defaultVersions);
        if (version === undefined)
          unresolved.add(keyOf(store.registry, pkg.name));
        else keep.add(store.dirOf(pkg, version));
      }
    }

    const removed: string[] = [];
    const drop = async (path: string) => {
      removed.push(path);
      await rm(path, { recursive: true, force: true });
    };
    const candidates: { path: string; name: string }[] = [];
    for (const entry of await children(join(packagesDir, PYPI_DIR))) {
      const path = join(packagesDir, PYPI_DIR, entry);
      candidates.push({
        path,
        name: keyOf('pypi', nameOfDir(path, undefined)),
      });
    }
    for (const entry of await children(packagesDir)) {
      if (entry === PYPI_DIR) continue;
      const path = join(packagesDir, entry);
      if (!entry.startsWith('@')) {
        candidates.push({ path, name: nameOfDir(path, undefined) });
        continue;
      }
      const inside = await children(path);
      for (const child of inside) {
        candidates.push({
          path: join(path, child),
          name: nameOfDir(join(path, child), entry),
        });
      }
      if (inside.length === 0) await rm(path, { recursive: true, force: true });
    }
    for (const { path, name } of candidates) {
      if (keep.has(path) || inflight.has(path) || unresolved.has(name))
        continue;
      await drop(path);
    }
    // A scope folder that lost its last package.
    for (const entry of await children(packagesDir)) {
      if (!entry.startsWith('@')) continue;
      const path = join(packagesDir, entry);
      if ((await children(path)).length === 0) {
        await rm(path, { recursive: true, force: true });
      }
    }

    for (const entry of await children(runtimesDir)) {
      const path = join(runtimesDir, entry);
      if (wanted.has(entry) || inflight.has(path)) continue;
      await drop(path);
    }
    if (removed.length > 0) log.info('launch.swept', { removed });
  }

  let sweeping: Promise<void> = Promise.resolve();

  return {
    prepare,
    pinImage,
    fetchLatest,
    sweep(config) {
      sweeping = sweeping.then(() =>
        doSweep(config).catch((error: unknown) => {
          log.warn('launch.sweep_failed', { message: messageOf(error) });
        }),
      );
      return sweeping;
    },
  };
}
