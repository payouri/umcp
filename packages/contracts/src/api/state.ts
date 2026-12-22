import type { RouteConfig } from '@hono/zod-openapi';
import { z } from 'zod';
import { ProblemSchema } from '../problem.ts';
import {
  ErrorSchema,
  HealthConfigSchema,
  HealthServerSchema,
  ServerStateSchema,
} from './health.ts';
import { ServerNameParamSchema } from './servers.ts';
import { UpdateSchema } from './versions.ts';

/** A call that waits for, or runs on, the server. */
export const InFlightCallSchema = z.object({
  /** Tells the calls of one server apart: unique for the life of the Gateway. */
  id: z.number().int().nonnegative(),
  /** The name of the Jeton of the Session that made the call. */
  token: z.string().optional(),
  tool: z.string(),
  elapsed_ms: z.number().int().nonnegative(),
});
export type InFlightCall = z.infer<typeof InFlightCallSchema>;

export const StateSnapshotSchema = z.object({
  /** When the Snapshot was last written by a start or a Discovery. */
  at: z.string(),
  tools: z.array(
    z.object({
      name: z.string(),
      description: z.string().optional(),
      /** The tool's `annotations.readOnlyHint`, present only when the server declares it. */
      readOnlyHint: z.boolean().optional(),
      /** The tool's `annotations.destructiveHint`, present only when the server declares it. */
      destructiveHint: z.boolean().optional(),
    }),
  ),
  /** The server's own `instructions`, as the Snapshot holds them. */
  instructions: z.string().optional(),
});

export const StateServerSchema = HealthServerSchema.extend({
  /** The sequence of the server's last Runtime error: 0 while it has had none. */
  last_error_seq: z.number().int().nonnegative(),
  /** When that error happened. Absent while there is none. */
  last_error_at: z.string().optional(),
  /** Absent until the server has been discovered. */
  snapshot: StateSnapshotSchema.optional(),
  calls: z.array(InFlightCallSchema),
});
export type StateServer = z.infer<typeof StateServerSchema>;

const DefaultProfileStateSchema = z.object({
  name: z.string(),
  enabled: z.boolean(),
});

/**
 * What the UI polls. It is built from the same internal state as `/health`
 * (spec section 11.2), with the Problems and the error sequences on top.
 */
export const StateSchema = z.object({
  /** Drawn at random when the Gateway starts: a new one means a restart. */
  boot_id: z.string(),
  config: HealthConfigSchema,
  /** The default Profile of the Config in service, when it sets one. */
  default_profile: DefaultProfileStateSchema.optional(),
  problems: z.array(ProblemSchema),
  servers: z.record(z.string(), StateServerSchema),
  /** The newer versions of the Versions par défaut, from the last check. */
  updates: z.array(UpdateSchema),
});
export type State = z.infer<typeof StateSchema>;

export const ServerActionSchema = z.object({
  /** The state of the server right after the action took hold. */
  state: ServerStateSchema,
});
export type ServerAction = z.infer<typeof ServerActionSchema>;

const unauthorized = {
  description: 'Missing or unknown bearer',
  content: { 'application/json': { schema: ErrorSchema } },
};
const notFound = {
  description: 'No launchable server has this name',
  content: { 'application/json': { schema: ErrorSchema } },
};

export const stateRoute = {
  method: 'get',
  path: '/api/state',
  security: [{ bearer: [] }],
  responses: {
    200: {
      description:
        'The Config, the Problems and every server, as the UI shows them.',
      content: { 'application/json': { schema: StateSchema } },
    },
    401: unauthorized,
  },
} as const satisfies RouteConfig;

export const restartServerRoute = {
  method: 'post',
  path: '/api/servers/{name}/restart',
  security: [{ bearer: [] }],
  request: { params: ServerNameParamSchema },
  responses: {
    200: {
      description:
        'The server is restarted: a failure and the crash count are cleared, which takes it out of `failed`. The old instance finishes its calls on its own, and the next call starts a new one.',
      content: { 'application/json': { schema: ServerActionSchema } },
    },
    401: unauthorized,
    404: notFound,
  },
} as const satisfies RouteConfig;

export const stopServerRoute = {
  method: 'post',
  path: '/api/servers/{name}/stop',
  security: [{ bearer: [] }],
  request: { params: ServerNameParamSchema },
  responses: {
    200: {
      description:
        'The server is stopped gracefully, once its calls in flight have ended. It sleeps, and the next call starts it again.',
      content: { 'application/json': { schema: ServerActionSchema } },
    },
    401: unauthorized,
    404: notFound,
  },
} as const satisfies RouteConfig;
