/**
 * The build target of the machine running the build: `${platform}-${arch}`,
 * which must be one of `targets`. Refusing the rest keeps `dist/umcp` from
 * holding a binary for another architecture that cannot run here.
 */
export function hostTarget<T extends string>(
  platform: string,
  arch: string,
  targets: readonly T[],
): T {
  const host = `${platform}-${arch}`;
  const target = targets.find((candidate) => candidate === host);
  if (target === undefined) {
    throw new Error(
      `no build target for ${host}: add it to targets in tools/build.ts (have ${targets.join(', ')})`,
    );
  }
  return target;
}

/**
 * The targets one `bun run build` compiles. With `--target <t>` (`linux-arm64`
 * or `bun-linux-arm64`), only that one. Without it, the machine's own target,
 * which lands in `dist/umcp`, then the cross-compiled `defaults`: on a
 * linux-x64 machine that is exactly `defaults`, as before.
 */
export function selectTargets<T extends string>(
  argv: readonly string[],
  host: T,
  defaults: readonly T[],
  known: readonly T[],
): T[] {
  const at = argv.indexOf('--target');
  if (at === -1) return [...new Set([host, ...defaults])];
  const raw = argv[at + 1];
  const wanted = raw?.replace(/^bun-/, '');
  const target = known.find((candidate) => candidate === wanted);
  if (target === undefined) {
    throw new Error(
      `unknown build target ${raw ?? '(missing)'}: expected one of ${known.map((name) => `bun-${name}`).join(', ')}`,
    );
  }
  return [target];
}
