import type { RouteConfig } from '@hono/zod-openapi';
import { z } from 'zod';
import { SERVER_NAME_PATTERN } from '../config/schema.ts';
import { ErrorSchema } from './health.ts';

const tokenName = z.string().regex(SERVER_NAME_PATTERN);

export const TokenInfoSchema = z.object({
  name: z.string(),
  created_at: z.string(),
  /** Null until the Jeton is used, and again after a restart: it is kept in memory only. */
  last_used_at: z.string().nullable(),
});
export type TokenInfo = z.infer<typeof TokenInfoSchema>;

export const TokensListSchema = z.object({ tokens: z.array(TokenInfoSchema) });

export const CreateTokenSchema = z.object({
  name: tokenName.meta({
    description: 'The Jeton name, under the rule of the entry names.',
  }),
});

export const TokenCreatedSchema = z.object({
  name: z.string(),
  value: z.string().meta({ description: 'Shown once, never again.' }),
  created_at: z.string(),
});
export type TokenCreated = z.infer<typeof TokenCreatedSchema>;

export const TokenNameParamSchema = z.object({
  name: tokenName.meta({
    description: 'The Jeton name.',
    param: { name: 'name', in: 'path' },
  }),
});

export const WhoamiSchema = z.object({ name: z.string() });
export type Whoami = z.infer<typeof WhoamiSchema>;

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: ErrorSchema } },
});

const unauthorized = errorResponse('Missing or unknown bearer');
const unavailable = errorResponse(
  'The Vault cannot be read: the master key does not open it',
);

export const whoamiRoute = {
  method: 'get',
  path: '/api/whoami',
  security: [{ bearer: [] }],
  responses: {
    200: {
      description: 'The name of the Jeton that made the request.',
      content: { 'application/json': { schema: WhoamiSchema } },
    },
    401: unauthorized,
  },
} as const satisfies RouteConfig;

export const listTokensRoute = {
  method: 'get',
  path: '/api/tokens',
  security: [{ bearer: [] }],
  responses: {
    200: {
      description: 'Every Jeton, without its value.',
      content: { 'application/json': { schema: TokensListSchema } },
    },
    401: unauthorized,
  },
} as const satisfies RouteConfig;

export const createTokenRoute = {
  method: 'post',
  path: '/api/tokens',
  security: [{ bearer: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: CreateTokenSchema } },
    },
  },
  responses: {
    201: {
      description:
        'The Jeton is created. Its value is in this answer and nowhere else.',
      content: { 'application/json': { schema: TokenCreatedSchema } },
    },
    401: unauthorized,
    409: errorResponse('A Jeton already has this name'),
    422: errorResponse('The name is not valid'),
    503: unavailable,
  },
} as const satisfies RouteConfig;

export const deleteTokenRoute = {
  method: 'delete',
  path: '/api/tokens/{name}',
  security: [{ bearer: [] }],
  request: { params: TokenNameParamSchema },
  responses: {
    204: { description: 'The Jeton is revoked: its next request is a 401.' },
    401: unauthorized,
    404: errorResponse('No such Jeton'),
    422: errorResponse('The name is not valid'),
    503: unavailable,
  },
} as const satisfies RouteConfig;
