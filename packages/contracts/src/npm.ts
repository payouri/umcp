import { z } from 'zod';

/**
 * The part of an installed package's `package.json` that the Gateway reads to
 * find the executable of a package launched without `-p`: `bin`, which is a
 * path (named after the package) or a map from executable names to paths.
 */
export const NpmPackageJsonSchema = z.looseObject({
  bin: z.union([z.string(), z.record(z.string(), z.string())]).optional(),
});
export type NpmPackageJson = z.infer<typeof NpmPackageJsonSchema>;

/**
 * The part of a bundled package's `package.json` that the build reads to write
 * the third-party licenses. `{ type }` is the legacy form of `license`.
 */
export const NpmLicenseManifestSchema = z.object({
  name: z.string(),
  version: z.string(),
  license: z.union([z.string(), z.object({ type: z.string() })]),
  author: z
    .union([z.string(), z.object({ name: z.string().optional() })])
    .optional(),
});
