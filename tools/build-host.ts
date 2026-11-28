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
