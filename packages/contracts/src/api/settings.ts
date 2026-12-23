import type { RouteConfig } from '@hono/zod-openapi';
import { z } from 'zod';
import { DefaultProfileSchema, SettingsSchema } from '../config/schema.ts';
import { conflict, errorResponse, invalid, unauthorized } from './servers.ts';

/** A change to the settings: the ones it names, and at least one. */
export const PatchSettingsSchema = SettingsSchema.strict().refine(
  (body) => Object.keys(body).length > 0,
  {
    message:
      'name at least one setting: idleTimeout, gatewayMemoryMax, openapi, logLevel or otel',
  },
);

export const putDefaultProfileRoute = {
  method: 'put',
  path: '/api/default-profile',
  security: [{ bearer: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: DefaultProfileSchema } },
    },
  },
  responses: {
    200: {
      description:
        'The default Profile is written: its name, and whether `/mcp` serves it.',
      content: { 'application/json': { schema: DefaultProfileSchema } },
    },
    401: unauthorized,
    409: conflict,
    422: invalid,
  },
} as const satisfies RouteConfig;

export const getSettingsRoute = {
  method: 'get',
  path: '/api/settings',
  security: [{ bearer: [] }],
  responses: {
    200: {
      description: 'The settings the file holds now, the ones it sets.',
      content: { 'application/json': { schema: SettingsSchema } },
    },
    401: unauthorized,
  },
} as const satisfies RouteConfig;

export const patchSettingsRoute = {
  method: 'patch',
  path: '/api/settings',
  security: [{ bearer: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: PatchSettingsSchema } },
    },
  },
  responses: {
    200: {
      description: 'The settings the file holds now, the ones it sets.',
      content: { 'application/json': { schema: SettingsSchema } },
    },
    401: unauthorized,
    409: conflict,
    422: invalid,
  },
} as const satisfies RouteConfig;

export const openapiRoute = {
  method: 'get',
  path: '/api/openapi.json',
  security: [{ bearer: [] }],
  responses: {
    200: {
      description:
        'The OpenAPI document of `/api/*` and `/health`, generated from the routes of `contracts`.',
      content: {
        'application/json': { schema: z.looseObject({ openapi: z.string() }) },
      },
    },
    401: unauthorized,
    404: errorResponse('`settings.openapi` is false'),
  },
} as const satisfies RouteConfig;
