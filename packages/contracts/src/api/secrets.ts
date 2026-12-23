import type { RouteConfig } from '@hono/zod-openapi';
import { z } from 'zod';
import { SECRET_NAME_PATTERN } from '../config/secrets.ts';
import { ErrorSchema } from './health.ts';

/** `ok`, `empty` (a value of zero characters) or `orphan` (nothing in the Config references it). */
export const SecretStateSchema = z.enum(['ok', 'empty', 'orphan']);
export type SecretState = z.infer<typeof SecretStateSchema>;

/** What the API says of a Secret: never its value, not even a preview. */
export const SecretInfoSchema = z.object({
  name: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
  /** The entries whose `env` references the Secret. */
  entries: z.array(z.string()),
  /** The headers of `settings.otel.headers` that reference the Secret. */
  otel_headers: z.array(z.string()),
  /** `empty` wins over `orphan`: an empty Secret breaks the entries that use it. */
  state: SecretStateSchema,
});
export type SecretInfo = z.infer<typeof SecretInfoSchema>;

export const SecretsListSchema = z.object({
  secrets: z.array(SecretInfoSchema),
});

export const SecretNameParamSchema = z.object({
  name: z
    .string()
    .regex(SECRET_NAME_PATTERN)
    .meta({
      description: 'The Secret name. Its slashes are encoded in the path.',
      param: { name: 'name', in: 'path' },
    }),
});

export const SecretValueSchema = z.object({
  value: z
    .string()
    .meta({ description: 'The new value. Zero characters is accepted.' }),
});

/** Where a plaintext value went: the variable it came from, and the Secret that holds it now. */
export const ImportedSecretSchema = z.object({
  entry: z.string(),
  variable: z.string(),
  /** Set for a value inside an object variable. */
  key: z.string().optional(),
  secret: z.string(),
});

export const ImportPlaintextSchema = z.object({
  imported: z.array(ImportedSecretSchema),
});
export type ImportPlaintext = z.infer<typeof ImportPlaintextSchema>;

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: ErrorSchema } },
});

const unauthorized = errorResponse('Missing or unknown bearer');
const unavailable = errorResponse(
  'The Vault cannot be read: the master key does not open it',
);

export const listSecretsRoute = {
  method: 'get',
  path: '/api/secrets',
  security: [{ bearer: [] }],
  responses: {
    200: {
      description: 'Every Secret of the Vault, without its value.',
      content: { 'application/json': { schema: SecretsListSchema } },
    },
    401: unauthorized,
    503: unavailable,
  },
} as const satisfies RouteConfig;

export const putSecretRoute = {
  method: 'put',
  path: '/api/secrets/{name}',
  security: [{ bearer: [] }],
  request: {
    params: SecretNameParamSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: SecretValueSchema } },
    },
  },
  responses: {
    200: {
      description:
        'The Secret is written. The entries that reference it restart on the next call, with no Discovery.',
      content: { 'application/json': { schema: SecretInfoSchema } },
    },
    401: unauthorized,
    422: errorResponse('The name or the body is not valid'),
    503: unavailable,
  },
} as const satisfies RouteConfig;

export const deleteSecretRoute = {
  method: 'delete',
  path: '/api/secrets/{name}',
  security: [{ bearer: [] }],
  request: { params: SecretNameParamSchema },
  responses: {
    204: {
      description:
        'The Secret is gone. The entries that still reference it are `config_missing`.',
    },
    401: unauthorized,
    404: errorResponse('No such Secret'),
    422: errorResponse('The name is not valid'),
    503: unavailable,
  },
} as const satisfies RouteConfig;

export const importPlaintextRoute = {
  method: 'post',
  path: '/api/secrets/import-plaintext',
  security: [{ bearer: [] }],
  responses: {
    200: {
      description:
        'Every plaintext value whose variable name looks like a secret now lives in the Vault, and the Config holds a reference.',
      content: { 'application/json': { schema: ImportPlaintextSchema } },
    },
    401: unauthorized,
    409: errorResponse('The Config file is in error: nothing can be rewritten'),
    503: unavailable,
  },
} as const satisfies RouteConfig;
