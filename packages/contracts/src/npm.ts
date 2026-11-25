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
