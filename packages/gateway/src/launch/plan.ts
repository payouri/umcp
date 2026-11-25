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
  /** `"command": "node"`: written as is, with the managed node. */
  | { kind: 'node' }
  /** `npx`, `uvx` or `uv tool run` in a form the Gateway does not read: written as is, wrapper included. */
  | { kind: 'wrapper' }
  /** Any other launcher: written as is. */
  | { kind: 'plain' }
  /** `npx` or `uvx` with a version that is neither exact nor `latest`: an input error. */
  | { kind: 'invalid'; reason: string };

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
