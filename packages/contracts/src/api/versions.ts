import type { RouteConfig } from '@hono/zod-openapi';
import { z } from 'zod';
import { REGISTRIES } from '../config/schema.ts';
import { errorResponse, invalid, unauthorized } from './servers.ts';

export const RegistrySchema = z.enum(REGISTRIES);

/** A newer version of a package that entries follow: what the UI offers to accept. */
export const UpdateSchema = z.object({
  registry: RegistrySchema,
  package: z.string(),
  /** The Version par défaut now in the Config. */
  current: z.string(),
  latest: z.string(),
  /** When the registry published `latest`, as an ISO date, when it says. */
  publishedAt: z.string().optional(),
  /** The enabled entries that follow the Version par défaut: an update restarts them. */
  entries: z.array(z.string()),
});
export type Update = z.infer<typeof UpdateSchema>;

export const UpdatesSchema = z.object({ updates: z.array(UpdateSchema) });
export type Updates = z.infer<typeof UpdatesSchema>;

export const VersionParamSchema = z.object({
  registry: RegistrySchema.meta({
    description: 'The registry of the package.',
    param: { name: 'registry', in: 'path' },
  }),
  package: z.string().meta({
    description: 'The package name. The slash of a scoped name is encoded.',
    param: { name: 'package', in: 'path' },
  }),
});

export const AcceptVersionSchema = z.object({
  /** The registry is in the path, so the exact-version rule of each registry is applied by the handler. */
  version: z.string().min(1),
});
export type AcceptVersion = z.infer<typeof AcceptVersionSchema>;

export const AcceptedVersionSchema = z.object({
  registry: RegistrySchema,
  package: z.string(),
  version: z.string(),
  /** The entries that follow this version: they are discovered again, then restarted. */
  entries: z.array(z.string()),
});
export type AcceptedVersion = z.infer<typeof AcceptedVersionSchema>;

export const checkVersionsRoute = {
  method: 'post',
  path: '/api/versions/check',
  security: [{ bearer: [] }],
  responses: {
    200: {
      description:
        'The registries are asked now, not at the next daily check. Gives every update on offer.',
      content: { 'application/json': { schema: UpdatesSchema } },
    },
    401: unauthorized,
  },
} as const satisfies RouteConfig;

export const acceptVersionRoute = {
  method: 'post',
  path: '/api/versions/{registry}/{package}',
  security: [{ bearer: [] }],
  request: {
    params: VersionParamSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: AcceptVersionSchema } },
    },
  },
  responses: {
    200: {
      description:
        'The Version par défaut is written. Every entry that follows it is discovered again, then its running instance is drained.',
      content: { 'application/json': { schema: AcceptedVersionSchema } },
    },
    401: unauthorized,
    404: errorResponse('The package has no Version par défaut'),
    409: errorResponse('The Config file is in error: fix it first'),
    422: invalid,
  },
} as const satisfies RouteConfig;
