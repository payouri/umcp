import type { RouteConfig } from '@hono/zod-openapi';
import { z } from 'zod';
import { SERVER_NAME_PATTERN, ServerEntrySchema } from '../config/schema.ts';
import { ErrorSchema } from './health.ts';

/** One reason an operation is refused: where, and why. */
export const ValidationErrorSchema = z.object({
  error: z.string(),
  errors: z.array(z.object({ path: z.string(), message: z.string() })),
});
export type ValidationError = z.infer<typeof ValidationErrorSchema>;

/**
 * An entry as the file holds it. It is not parsed against the schema: an
 * entry written by hand may be invalid, and it is still readable and removable.
 */
export const StoredEntrySchema = z.record(z.string(), z.unknown());

export const ServerNameParamSchema = z.object({
  name: z.string().meta({
    description: 'The entry name, as written in `mcpServers`.',
    param: { name: 'name', in: 'path' },
  }),
});

export const IfMatchHeaderSchema = z.object({
  'if-match': z
    .string()
    .optional()
    .meta({
      description:
        'The ETag of the entry as the caller read it. Required: absent answers 428.',
      param: { name: 'if-match', in: 'header' },
    }),
});

export const CreateServerSchema = z.object({
  name: z.string().regex(SERVER_NAME_PATTERN).meta({
    description:
      'The entry name: lowercase letters, digits and `-`, 32 characters at most.',
  }),
  entry: ServerEntrySchema,
});

export const PatchServerSchema = z.object({
  disabled: z.boolean().meta({
    description:
      'true writes `disabled`. false removes the key, it never writes `false`.',
  }),
});

const etagHeaders = z.object({
  etag: z.string().meta({
    description: 'Fingerprint of the entry: change it, and a write is refused.',
  }),
});

export const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: ErrorSchema } },
});

export const unauthorized = errorResponse('Missing or unknown bearer');
export const invalid = {
  description:
    'The operation would produce an invalid entry, or the name is not valid',
  content: { 'application/json': { schema: ValidationErrorSchema } },
};
const notFound = errorResponse('No such entry');
export const conflict = errorResponse(
  'The Config file is in error: fix it first',
);
export const changed = errorResponse(
  'The entry changed since the caller read it',
);
export const required = errorResponse('No If-Match header');

const stored = (description: string) => ({
  description,
  headers: etagHeaders,
  content: { 'application/json': { schema: StoredEntrySchema } },
});

export const createServerRoute = {
  method: 'post',
  path: '/api/servers',
  security: [{ bearer: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: CreateServerSchema } },
    },
  },
  responses: {
    201: stored('The entry is written.'),
    401: unauthorized,
    409: errorResponse(
      'An entry already has this name, or the Config file is in error',
    ),
    422: invalid,
  },
} as const satisfies RouteConfig;

export const getServerRoute = {
  method: 'get',
  path: '/api/servers/{name}',
  security: [{ bearer: [] }],
  request: { params: ServerNameParamSchema },
  responses: {
    200: stored('The entry as the file holds it, with its fingerprint.'),
    401: unauthorized,
    404: notFound,
    409: conflict,
  },
} as const satisfies RouteConfig;

export const putServerRoute = {
  method: 'put',
  path: '/api/servers/{name}',
  security: [{ bearer: [] }],
  request: {
    params: ServerNameParamSchema,
    headers: IfMatchHeaderSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: ServerEntrySchema } },
    },
  },
  responses: {
    200: stored(
      'The entry is replaced, leaf by leaf: the comments of the leaves that did not change stay.',
    ),
    401: unauthorized,
    404: notFound,
    409: conflict,
    412: changed,
    422: invalid,
    428: required,
  },
} as const satisfies RouteConfig;

export const patchServerRoute = {
  method: 'patch',
  path: '/api/servers/{name}',
  security: [{ bearer: [] }],
  request: {
    params: ServerNameParamSchema,
    headers: IfMatchHeaderSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: PatchServerSchema } },
    },
  },
  responses: {
    200: stored('The entry is enabled or disabled.'),
    401: unauthorized,
    404: notFound,
    409: conflict,
    412: changed,
    422: invalid,
    428: required,
  },
} as const satisfies RouteConfig;

export const deleteServerRoute = {
  method: 'delete',
  path: '/api/servers/{name}',
  security: [{ bearer: [] }],
  request: { params: ServerNameParamSchema, headers: IfMatchHeaderSchema },
  responses: {
    204: {
      description:
        'The entry is gone, and so is its name in every Profile that listed it.',
    },
    401: unauthorized,
    404: notFound,
    409: conflict,
    412: changed,
    428: required,
  },
} as const satisfies RouteConfig;
