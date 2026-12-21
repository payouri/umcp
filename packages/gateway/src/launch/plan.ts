import { isExactVersion } from '@umcp/contracts';

/** An npm package an entry names, at an exact version or at `latest`. */
export interface NpmPackage {
  name: string;
  version: string;
}

/** A PyPI package an entry names, at an exact version or at `latest`. */
export interface PypiPackage {
  /** Normalised (PEP 503): lowercase, runs of `-`, `_` and `.` made one `-`. */
  name: string;
  version: string;
}

/** An option of `docker run` as the entry wrote it, and its value. */
export interface WrittenOption {
  tokens: string[];
  value: string;
}

/** What the Gateway makes of an entry's `command` and `args` (spec section 8.1). */
export type LaunchPlan =
  /** `npx` in a form the Gateway reads: the packages are installed, not run through npx. */
  | {
      kind: 'npm';
      /** In the order of the entry: the `-p` ones, or the one package named. */
      packages: NpmPackage[];
      /** The executable, or `undefined` to read it from the package. */
      bin: string | undefined;
      args: string[];
    }
  /** `uvx` or `uv tool run` in a form the Gateway reads: a venv per package, no uv at run time. */
  | {
      kind: 'pypi';
      /** The `--from` package (or the one named), then the `--with` ones. */
      packages: PypiPackage[];
      /** The executable to run, as the entry wrote it. */
      bin: string;
      args: string[];
    }
  /**
   * `docker run` in a form the Gateway reads: `-i` and `--rm` are added
   * where they are missing, and a name of its own and the label of the
   * Gateway always (`dockerRunArgs`).
   */
  | {
      kind: 'docker';
      /** The options before the image, less `-i`, `--rm` and `--name`, as written. */
      options: string[];
      image: string;
      /** What follows the image: it goes to the container, not to docker. */
      args: string[];
      /** The `--name` the entry wrote, which the Gateway replaces. */
      writtenName: string | undefined;
      /**
       * The `-m` or `--memory` the entry wrote, out of `options`: the entry's
       * `memoryMax` replaces it, and it goes back when there is none.
       */
      writtenMemory: WrittenOption | undefined;
      /**
       * The `--memory-swap` the entry wrote, out of `options`: docker refuses a
       * swap below `-m`, so it goes with the written `-m` when `memoryMax`
       * replaces it.
       */
      writtenSwap: WrittenOption | undefined;
    }
  /** `"command": "node"`: written as is, with the managed node. */
  | { kind: 'node' }
  /** `npx`, `uvx` or `uv tool run` in a form the Gateway does not read: written as is, wrapper included. */
  | { kind: 'wrapper' }
  /** Any other launcher: written as is. */
  | { kind: 'plain' }
  /** `npx` or `uvx` with a version that is neither exact nor `latest`: an input error. */
  | { kind: 'invalid'; reason: string };

/** The options of `docker run` that take a value, long and short. */
const DOCKER_VALUE_OPTIONS = new Set([
  '--add-host',
  '--cap-add',
  '--cap-drop',
  '--cpus',
  '--device',
  '--dns',
  '--entrypoint',
  '--env',
  '--env-file',
  '--gpus',
  '--group-add',
  '--hostname',
  '--label',
  '--log-driver',
  '--log-opt',
  '--memory',
  '--memory-swap',
  '--mount',
  '--net',
  '--network',
  '--pid',
  '--pids-limit',
  '--platform',
  '--publish',
  '--pull',
  '--restart',
  '--security-opt',
  '--shm-size',
  '--tmpfs',
  '--ulimit',
  '--user',
  '--volume',
  '--workdir',
  '-e',
  '-h',
  '-l',
  '-m',
  '-p',
  '-u',
  '-v',
  '-w',
]);

/** The options of `docker run` that take none and leave stdio alone. */
const DOCKER_FLAG_OPTIONS = new Set([
  '--init',
  '--privileged',
  '--read-only',
  '--publish-all',
  '--oom-kill-disable',
  '-P',
]);

/** The short options that can be written together, `-iP`. */
const DOCKER_SHORT_FLAGS = 'iPdt';

const DOCKER_STDIO_BREAKERS: Record<string, string> = {
  '-d': '-d',
  '--detach': '-d',
  '-t': '-t',
  '--tty': '-t',
};

const stdioBreak = (option: string) =>
  `docker run ${option} breaks the stdio relay: the MCP server talks over the container's stdin and stdout, remove ${option}`;

/** `docker run`: the options, the image, then the arguments of the container. */
function planDocker(args: readonly string[]): LaunchPlan {
  if (args[0] !== 'run') return { kind: 'plain' };
  const options: string[] = [];
  let writtenName: string | undefined;
  let writtenMemory: WrittenOption | undefined;
  let writtenSwap: WrittenOption | undefined;
  let index = 1;
  for (; index < args.length; index++) {
    const arg = args[index] as string;
    if (!arg.startsWith('-')) break;
    // `--`, `-` and the like: not a form the Gateway reads.
    if (arg === '-' || arg === '--') return { kind: 'plain' };
    const equals = arg.startsWith('--') ? arg.indexOf('=') : -1;
    const flag = equals === -1 ? arg : arg.slice(0, equals);
    const attached = equals === -1 ? undefined : arg.slice(equals + 1);
    const breaker = DOCKER_STDIO_BREAKERS[flag];
    if (breaker !== undefined) {
      if (attached === 'false') continue;
      return { kind: 'invalid', reason: stdioBreak(breaker) };
    }
    if (flag === '--interactive' || flag === '--rm') {
      if (attached === 'false') return { kind: 'plain' };
      continue;
    }
    if (flag === '--name') {
      const value = attached ?? args[++index];
      if (value === undefined || value === '') return { kind: 'plain' };
      writtenName = value;
      continue;
    }
    if (flag === '-m' || flag === '--memory' || flag === '--memory-swap') {
      const value = attached ?? args[index + 1];
      if (value === undefined) return { kind: 'plain' };
      const written = {
        tokens: attached === undefined ? [arg, value] : [arg],
        value,
      };
      if (flag === '--memory-swap') writtenSwap = written;
      else writtenMemory = written;
      if (attached === undefined) index++;
      continue;
    }
    if (DOCKER_VALUE_OPTIONS.has(flag)) {
      if (attached !== undefined) options.push(arg);
      else {
        const value = args[index + 1];
        if (value === undefined) return { kind: 'plain' };
        options.push(arg, value);
        index++;
      }
      continue;
    }
    if (
      DOCKER_FLAG_OPTIONS.has(flag) &&
      (attached === undefined || attached === 'true')
    ) {
      options.push(arg);
      continue;
    }
    if (!arg.startsWith('--') && arg.length > 2) {
      const letters = arg.slice(1);
      // `-m` is read from its attached value, so its memory limit is kept
      // apart from the other options.
      if (DOCKER_VALUE_OPTIONS.has(`-${letters[0]}`)) {
        if (letters[0] === 'm') {
          writtenMemory = { tokens: [arg], value: letters.slice(1) };
        } else options.push(arg);
        continue;
      }
      // A bundled `-d` or `-t` breaks the stdio like its long form, so it is
      // refused.
      if (
        letters.split('').every((letter) => DOCKER_SHORT_FLAGS.includes(letter))
      ) {
        const breaking = ['d', 't'].find((letter) => letters.includes(letter));
        if (breaking !== undefined) {
          return { kind: 'invalid', reason: stdioBreak(`-${breaking}`) };
        }
        const rest = letters.replaceAll('i', '');
        if (rest !== '') options.push(`-${rest}`);
        continue;
      }
    }
    if (flag === '-i') continue;
    // An option the Gateway does not know may take a value: where the image
    // starts is unknown, so the entry is launched as written.
    return { kind: 'plain' };
  }
  const image = args[index];
  if (image === undefined) return { kind: 'plain' };
  return {
    kind: 'docker',
    options,
    image,
    args: args.slice(index + 1),
    writtenName,
    writtenMemory,
    writtenSwap,
  };
}

/** What an image reference says about the version of the image. */
export interface ImageRef {
  /** The image as written, without its tag or digest: `mcp/grafana`, `ghcr.io/x/y`. */
  repository: string;
  /** The tag as written, or `latest`. */
  tag: string;
  /** The digest the entry is pinned to, or `undefined` when it follows a tag. */
  digest: string | undefined;
  /** `repository:tag`: the line of `defaultVersions.docker`. */
  key: string;
}

/**
 * `name`, `name:tag`, `name@sha256:…` or `name:tag@sha256:…`. A port in the
 * registry host (`localhost:5000/x`) is not a tag.
 */
export function parseImage(image: string): ImageRef {
  const at = image.indexOf('@');
  const digest = at === -1 ? undefined : image.slice(at + 1);
  const named = at === -1 ? image : image.slice(0, at);
  const colon = named.lastIndexOf(':');
  const hasTag = colon > named.lastIndexOf('/');
  const repository = hasTag ? named.slice(0, colon) : named;
  const tag = hasTag ? named.slice(colon + 1) : 'latest';
  return { repository, tag, digest, key: `${repository}:${tag}` };
}

/** The image to run at `digest`: `repository@digest`, the tag left out. */
export const pinnedImage = (image: string, digest: string) =>
  `${parseImage(image).repository}@${digest}`;

/**
 * What `dockerRunArgs` replaces in the options an entry wrote, as Problems.
 * It sits next to `dockerRunArgs` so that both change together.
 */
export function dockerOverrides(
  plan: Extract<LaunchPlan, { kind: 'docker' }>,
  entry: string,
  memoryMax?: string,
): {
  code: 'docker_name_replaced' | 'docker_memory_replaced';
  message: string;
}[] {
  const overrides: ReturnType<typeof dockerOverrides> = [];
  if (plan.writtenName !== undefined) {
    overrides.push({
      code: 'docker_name_replaced',
      message: `--name ${plan.writtenName} is replaced by a name of each instance, umcp-<gateway>-${entry}-<n>, so that stopping and cleaning up find the container`,
    });
  }
  if (memoryMax !== undefined) {
    const ignored = [
      plan.writtenMemory && `-m ${plan.writtenMemory.value}`,
      plan.writtenSwap && `--memory-swap ${plan.writtenSwap.value}`,
    ].filter((written) => written !== undefined);
    if (ignored.length > 0) {
      overrides.push({
        code: 'docker_memory_replaced',
        message: `${ignored.join(' and ')} ${ignored.length === 1 ? 'is' : 'are'} ignored: memoryMax ${memoryMax} is passed to docker as -m instead`,
      });
    }
  }
  return overrides;
}

/**
 * The `args` of a `docker run` plan once completed: `-i`, `--rm`, the name of
 * the instance and the label of the Gateway are always there. `memoryMax` goes
 * in `-m` as written (docker reads K, M, G and T in base 1024, like the Config)
 * and wins over a `-m` and a `--memory-swap` of the entry. `image` replaces the
 * image of the plan: the digest a tag was pinned to.
 */
export function dockerRunArgs(
  plan: Extract<LaunchPlan, { kind: 'docker' }>,
  container: { name: string; label: string },
  memoryMax?: string,
  image: string = plan.image,
): string[] {
  const memory =
    memoryMax !== undefined
      ? ['-m', memoryMax]
      : [
          ...(plan.writtenMemory?.tokens ?? []),
          ...(plan.writtenSwap?.tokens ?? []),
        ];
  return [
    'run',
    '-i',
    '--rm',
    '--name',
    container.name,
    '--label',
    container.label,
    ...memory,
    ...plan.options,
    image,
    ...plan.args,
  ];
}

const PACKAGE_NAME = /^(@[a-z0-9~-][a-z0-9._~-]*\/)?[a-z0-9~-][a-z0-9._~-]*$/;

/**
 * `name`, `name@1.2.3` or `name@latest`, scoped or not. `undefined` when the
 * text is no registry package (a path, a URL, `github:`): npx would read it
 * its own way, so the entry is not one the Gateway reads.
 */
function parsePackage(
  text: string,
): NpmPackage | { error: string } | undefined {
  const at = text.indexOf('@', 1);
  const name = at === -1 ? text : text.slice(0, at);
  if (!PACKAGE_NAME.test(name)) return undefined;
  if (at === -1) return { name, version: 'latest' };
  const version = text.slice(at + 1);
  if (version === 'latest' || isExactVersion(version, 'npm')) {
    return { name, version };
  }
  return {
    error: `${text}: only an exact version or latest is supported ("${version}" is a range or a tag). Write ${name}@<x.y.z>`,
  };
}

const PYPI_NAME = /^([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)(.*)$/;

/** PEP 503: the name PyPI compares packages by. */
export const normalizePypiName = (name: string) =>
  name.toLowerCase().replace(/[-_.]+/g, '-');

/**
 * `name`, `name@1.2.3`, `name==1.2.3` or `name@latest`. `undefined` when the
 * text is no registry package (a path, a URL): uv would read it its own way.
 */
function parsePypiPackage(
  text: string,
): { package: PypiPackage; bin: string } | { error: string } | undefined {
  const match = PYPI_NAME.exec(text);
  if (match === null) return undefined;
  const written = match[1] as string;
  const rest = match[2] as string;
  const name = normalizePypiName(written);
  const found = (version: string) => ({
    package: { name, version },
    bin: written,
  });
  if (rest === '') return found('latest');
  const version = rest.startsWith('@')
    ? rest.slice(1)
    : rest.startsWith('==')
      ? rest.slice(2)
      : undefined;
  if (version === undefined) {
    // A range or extras are input errors; a path or a URL is uv's to read.
    if (!/^[[<>~!=,]/.test(rest)) return undefined;
    return {
      error: `${text}: only an exact version or latest is supported. Write ${written}==<x.y.z>`,
    };
  }
  if (version === 'latest' || isExactVersion(version, 'pypi'))
    return found(version);
  return {
    error: `${text}: only an exact version or latest is supported ("${version}" is a range or a tag). Write ${written}==<x.y.z>`,
  };
}

/** The options of uvx that the Gateway reads: `--from` and `--with`. */
function planUvx(args: readonly string[]): LaunchPlan {
  let from: string | undefined;
  const withs: string[] = [];
  let index = 0;
  for (; index < args.length; index++) {
    const arg = args[index] as string;
    const equals = arg.indexOf('=');
    const flag =
      arg.startsWith('--') && equals !== -1 ? arg.slice(0, equals) : arg;
    if (flag !== '--from' && flag !== '--with') break;
    const value = flag === arg ? args[++index] : arg.slice(equals + 1);
    if (value === undefined || value === '') return { kind: 'wrapper' };
    if (flag === '--from') {
      if (from !== undefined) return { kind: 'wrapper' };
      from = value;
    } else withs.push(value);
  }
  const first = args[index];
  if (first === undefined || first.startsWith('-')) return { kind: 'wrapper' };

  const packages: PypiPackage[] = [];
  let bin: string | undefined;
  const named = from === undefined ? [first, ...withs] : [from, ...withs];
  for (const [position, text] of named.entries()) {
    const parsed = parsePypiPackage(text);
    if (parsed === undefined) return { kind: 'wrapper' };
    if ('error' in parsed) return { kind: 'invalid', reason: parsed.error };
    packages.push(parsed.package);
    if (position === 0 && from === undefined) bin = parsed.bin;
  }
  return {
    kind: 'pypi',
    packages,
    bin: bin ?? first,
    args: args.slice(index + 1),
  };
}

/** The options of npx that the Gateway reads: `-y` and `-p`. */
export function planLaunch(
  command: string,
  args: readonly string[],
): LaunchPlan {
  if (command === 'node') return { kind: 'node' };
  if (command === 'docker') return planDocker(args);
  if (command === 'uvx') return planUvx(args);
  if (command === 'uv' && args[0] === 'tool' && args[1] === 'run') {
    return planUvx(args.slice(2));
  }
  if (command !== 'npx') return { kind: 'plain' };

  const specs: string[] = [];
  let index = 0;
  for (; index < args.length; index++) {
    const arg = args[index] as string;
    if (arg === '-y' || arg === '--yes') continue;
    if (arg === '-p' || arg === '--package') {
      const value = args[index + 1];
      if (value === undefined) return { kind: 'wrapper' };
      specs.push(value);
      index++;
      continue;
    }
    if (arg.startsWith('--package=')) {
      specs.push(arg.slice('--package='.length));
      continue;
    }
    break;
  }
  const first = args[index];
  // An option that is not read, a lone `--`, or nothing to run.
  if (first === undefined || first.startsWith('-')) return { kind: 'wrapper' };

  const withP = specs.length > 0;
  const named = withP ? specs : [first];
  const packages: NpmPackage[] = [];
  for (const text of named) {
    const parsed = parsePackage(text);
    if (parsed === undefined) return { kind: 'wrapper' };
    if ('error' in parsed) return { kind: 'invalid', reason: parsed.error };
    packages.push(parsed);
  }
  return {
    kind: 'npm',
    packages,
    bin: withP ? first : undefined,
    args: args.slice(index + 1),
  };
}
