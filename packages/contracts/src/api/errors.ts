import type { RouteConfig } from '@hono/zod-openapi';
import { z } from 'zod';
import { ErrorSchema } from './health.ts';
import { ServerNameParamSchema } from './servers.ts';

/** The levels of a `notifications/message` that become Runtime errors: `error` and worse. */
export const RuntimeErrorLevelSchema = z.enum([
  'error',
  'critical',
  'alert',
  'emergency',
]);
export type RuntimeErrorLevel = z.infer<typeof RuntimeErrorLevelSchema>;

/** The four codes a Module raises an alert with (spec section 12.3). */
export const ModuleReasonSchema = z.enum([
  'auth_rejected',
  'unreachable',
  'upstream_error',
  'contract_mismatch',
]);
export type ModuleReason = z.infer<typeof ModuleReasonSchema>;

/**
 * The `data` of a Module's alert. Tolerant: a field added later is dropped,
 * and anything that does not fit is an ordinary message.
 */
export const ModuleAlertSchema = z.object({
  module: z.string(),
  reason: ModuleReasonSchema,
  tool: z.string().optional(),
});
export type ModuleAlert = z.infer<typeof ModuleAlertSchema>;

/** A dated event an aggregated server reported while it ran. Never persisted. */
export const RuntimeErrorSchema = z.object({
  /** Increases by one per error of a server, from 1. */
  seq: z.number().int().positive(),
  at: z.string(),
  level: RuntimeErrorLevelSchema,
  logger: z.string().optional(),
  /** The `data` of the notification, masked: the text, or its JSON. */
  message: z.string(),
  /** Set when the server is a Module that raised one of its known codes. */
  alert: ModuleAlertSchema.optional(),
});
export type RuntimeError = z.infer<typeof RuntimeErrorSchema>;

export const RuntimeErrorsSchema = z.object({
  /** Oldest first. At most 50 are kept per server. */
  errors: z.array(RuntimeErrorSchema),
  /** The sequence of the last error, 0 while there is none. */
  last_seq: z.number().int().nonnegative(),
});
export type RuntimeErrors = z.infer<typeof RuntimeErrorsSchema>;

export const ErrorsQuerySchema = z.object({
  since: z.coerce
    .number()
    .int()
    .nonnegative()
    .optional()
    .meta({
      description:
        'Only the errors with a sequence above this one. Absent means all that are kept.',
      param: { name: 'since', in: 'query' },
    }),
});

export const serverErrorsRoute = {
  method: 'get',
  path: '/api/servers/{name}/errors',
  security: [{ bearer: [] }],
  request: { params: ServerNameParamSchema, query: ErrorsQuerySchema },
  responses: {
    200: {
      description: 'The Runtime errors of the server, in memory, oldest first.',
      content: { 'application/json': { schema: RuntimeErrorsSchema } },
    },
    401: {
      description: 'Missing or unknown bearer',
      content: { 'application/json': { schema: ErrorSchema } },
    },
    404: {
      description: 'No entry has this name',
      content: { 'application/json': { schema: ErrorSchema } },
    },
  },
} as const satisfies RouteConfig;
