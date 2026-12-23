/**
 * The version a build is asked to carry, `undefined` when it is asked for none.
 * Anything but X.Y.Z is refused, the empty string included: it is what a
 * workflow passes when it reads an output that does not exist.
 */
export function buildVersion(raw: string | undefined): string | undefined {
  if (raw !== undefined && !/^\d+\.\d+\.\d+$/.test(raw)) {
    throw new Error(
      `UMCP_BUILD_VERSION is "${raw}", expected X.Y.Z with no leading v`,
    );
  }
  return raw;
}
