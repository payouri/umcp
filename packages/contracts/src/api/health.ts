import type { RouteConfig } from '@hono/zod-openapi';
import { z } from 'zod';

/**
 * A type-only import of `RouteConfig` keeps `@hono/zod-openapi` out of the
 * front's bundle: the routes are plain objects that satisfy it, and only the
 * Gateway turns them into handlers with `app.openapi`.
 */

export const HealthStatusSchema = z.enum(['ok', 'degraded']);

export const HealthConfigSchema = z.object({
  state: z.enum(['ok', 'error']),
  /** When the Config now in service was loaded. */
  loaded_at: z.string(),
  /** Set when `state` is `error`: why the last read failed, and where. */
  message: z.string().optional(),
  line: z.number().int().positive().optional(),
  column: z.number().int().positive().optional(),
});

/** The nine states of an aggregated server (spec section 9.7). */
export const ServerStateSchema = z.enum([
  'sleeping',
  'starting',
  'running',
  'stopping',
  'crashed',
  'failed',
  'config_missing',
  'invalid',
  'disabled',
]);
export type ServerState = z.infer<typeof ServerStateSchema>;

/** The last instance that ended on its own, of bounded size. */
export const HealthLastCrashSchema = z.object({
  at: z.string(),
  /** `exit` also covers a code 0; `hang` is a server that stopped answering pings. */
  cause: z.enum(['exit', 'hang', 'start']),
  code: z.number().int().nullable(),
  signal: z.string().nullable(),
  /** 50 lines at most, masked. Freed by the next successful start. */
  stderr_tail: z.array(z.string()),
  /**
   * Present when the start failed twice: `server/discover` got no answer, then
   * `initialize` failed on a new process.
   */
  after_probe: z
    .object({ outcome: z.enum(['silence', 'exit']), cause: z.string() })
    .optional(),
});

export const HealthServerSchema = z.object({
  state: ServerStateSchema,
  /** When the server entered this state. */
  since: z.string().optional(),
  /** Why the server is `failed` or `invalid`. */
  reason: z.string().optional(),
  pid: z.number().int().optional(),
  /**
   * `memory.current` of its sub-cgroup, in MiB. Absent in process-group mode.
   * For a docker entry, `memory.current` of the container's cgroup, in either mode.
   */
  memory_mib: z.number().int().nonnegative().optional(),
  /**
   * True when `memory_mib` is a container's: `memory.current` counts the page
   * cache, so it reads higher than the PSS of the servers that are not docker.
   */
  memory_includes_page_cache: z.boolean().optional(),
  in_flight: z.number().int().nonnegative().optional(),
  tools: z.number().int().nonnegative().optional(),
  protocol: z.string().optional(),
  /** Consecutive crashes. */
  crashes: z.number().int().nonnegative().optional(),
  last_crash: HealthLastCrashSchema.optional(),
  /** The names of the Secrets a `config_missing` server lacks. */
  missing: z.array(z.string()).optional(),
});

export type HealthServer = z.infer<typeof HealthServerSchema>;

/** How the processes of a server are kept together (spec section 9.1). */
export const HealthIsolationSchema = z.enum(['cgroup', 'process-group']);
export type HealthIsolation = z.infer<typeof HealthIsolationSchema>;

export const HealthMemorySchema = z.object({
  /** The PSS of the Gateway's own process, in MiB. Absent where it cannot be read. */
  gateway_pss_mib: z.number().int().nonnegative().optional(),
  /** The sum of the servers' `memory.current`, in MiB. Absent in process-group mode. */
  servers_mib: z.number().int().nonnegative().optional(),
});

export const HealthSchema = z.object({
  status: HealthStatusSchema,
  version: z.string(),
  uptime_s: z.number().int().nonnegative(),
  isolation: HealthIsolationSchema,
  config: HealthConfigSchema,
  memory: HealthMemorySchema,
  servers: z.record(z.string(), HealthServerSchema),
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
        'The Gateway answers. `degraded` means the Gateway is still starting (`/mcp` answers 503), the Config file is in error, or a server is `failed`, `config_missing` or `invalid`. A server that sleeps is listed as `sleeping`, not as a fault.',
      content: { 'application/json': { schema: HealthSchema } },
    },
    401: {
      description: 'Missing or unknown bearer',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
} as const satisfies RouteConfig;
