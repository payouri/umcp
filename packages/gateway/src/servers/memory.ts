const UNITS: Record<string, number> = {
  K: 1024,
  M: 1024 ** 2,
  G: 1024 ** 3,
  T: 1024 ** 4,
};

/**
 * `memoryMax` in the systemd syntax, base 1024 (`"512M"`), as the bytes that go
 * to `memory.max`. The Config schema has already checked the shape.
 */
export function memoryMaxBytes(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const match = /^(\d+)([KMGT])?$/.exec(value);
  if (match === null) return undefined;
  return (
    Number(match[1]) * (match[2] === undefined ? 1 : (UNITS[match[2]] ?? 1))
  );
}
