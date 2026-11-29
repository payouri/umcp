import { z } from 'zod';

/** The parts of an image manifest or index that the Gateway reads (registry API v2). */
export const ImageManifestSchema = z.looseObject({
  config: z.looseObject({ digest: z.string().optional() }).optional(),
  manifests: z
    .array(
      z.looseObject({
        digest: z.string().optional(),
        platform: z
          .looseObject({
            os: z.string().optional(),
            architecture: z.string().optional(),
          })
          .optional(),
      }),
    )
    .optional(),
});
export type ImageManifest = z.infer<typeof ImageManifestSchema>;

/** The `created` date of an image config blob. */
export const ImageConfigSchema = z.looseObject({
  created: z.string().optional(),
});

/** The answer of a registry token endpoint. */
export const RegistryTokenSchema = z.looseObject({
  token: z.string().optional(),
  access_token: z.string().optional(),
});
