import type { RouteConfig } from '@hono/zod-openapi';
import { z } from 'zod';

/**
 * A type-only import of `RouteConfig` keeps `@hono/zod-openapi` out of the
 * front's bundle: the routes are plain objects that satisfy it, and only the
 * Gateway turns them into handlers with `app.openapi`.
 */

export const HealthStatusSchema = z.enum(['ok', 'degraded']);

export const HealthSchema = z.object({
  status: HealthStatusSchema,
  version: z.string(),
  uptime_s: z.number().int().nonnegative(),
});
export type Health = z.infer<typeof HealthSchema>;

export const ErrorSchema = z.object({ error: z.string() });

export const healthRoute = {
  method: 'get',
  path: '/health',
  security: [{ bearer: [] }],
  responses: {
    200: {
      description:
        'The Gateway answers. `degraded` means the Gateway is still starting (`/mcp` answers 503) or has a fault to look at.',
      content: { 'application/json': { schema: HealthSchema } },
    },
    401: {
      description: 'Missing or unknown bearer',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
} as const satisfies RouteConfig;
