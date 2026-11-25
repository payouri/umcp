import type { RouteConfig } from '@hono/zod-openapi';
import { z } from 'zod';
import { ErrorSchema, ServerStateSchema } from './health.ts';

/**
 * The two routes `measure.py` calls with `curl` (spec section 9.9). They are
 * the only routes held stable: a change here breaks the measurement script.
 */

export const PrewarmSchema = z.object({
  /** The state of each launched server once the call returns: `running`, or the state that kept it from running. */
  servers: z.record(z.string(), ServerStateSchema),
});
export type Prewarm = z.infer<typeof PrewarmSchema>;

export const StopAllSchema = z.object({
  /** The servers that had a process, now gone. */
  stopped: z.array(z.string()),
});
export type StopAll = z.infer<typeof StopAllSchema>;

const unauthorized = {
  description: 'Missing or unknown bearer',
  content: { 'application/json': { schema: ErrorSchema } },
};

export const prewarmRoute = {
  method: 'post',
  path: '/api/prewarm',
  security: [{ bearer: [] }],
  responses: {
    200: {
      description:
        'Every launchable server (not `disabled`, `invalid`, `config_missing` or `failed`) was launched, and each is now `running` or has failed. They ignore `idleTimeout` until `/api/stop-all`.',
      content: { 'application/json': { schema: PrewarmSchema } },
    },
    401: unauthorized,
  },
} as const satisfies RouteConfig;

export const stopAllRoute = {
  method: 'post',
  path: '/api/stop-all',
  security: [{ bearer: [] }],
  responses: {
    200: {
      description:
        'Every server was stopped gracefully and every sub-cgroup is empty. `idleTimeout` applies again. The Config is untouched and the next call starts a server as usual.',
      content: { 'application/json': { schema: StopAllSchema } },
    },
    401: unauthorized,
  },
} as const satisfies RouteConfig;
