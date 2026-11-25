import type { RouteConfig } from '@hono/zod-openapi';
import { z } from 'zod';
import {
  RESERVED_PROFILE_NAME,
  SERVER_NAME_PATTERN,
} from '../config/schema.ts';
import {
  changed,
  conflict,
  errorResponse,
  IfMatchHeaderSchema,
  invalid,
  required,
  unauthorized,
} from './servers.ts';

const MEMBERS = z.array(z.string().min(1)).meta({
  description:
    'The names of the entries the Profile exposes. The order does not matter, and a name listed twice is refused.',
});

/**
 * The body of a Profile write. Strict: `instructions` is reserved for V1.1
 * (spec section 7.4), and any other unknown field is a mistake too.
 */
const unknownField = (issue: { code: string; keys?: string[] }) => {
  if (issue.code !== 'unrecognized_keys') return undefined;
  return issue.keys?.includes('instructions')
    ? 'the field instructions is reserved: a Profile has no instructions of its own in V1'
    : `unknown field ${issue.keys?.join(', ')}`;
};

export const ProfileBodySchema = z.strictObject(
  { servers: MEMBERS },
  { error: unknownField },
);

export const ProfileNameSchema = z
  .string()
  .regex(SERVER_NAME_PATTERN)
  .refine((name) => name !== RESERVED_PROFILE_NAME, {
    message: '`all` is reserved: it is the Profile of every server',
  })
  .meta({
    description:
      'The Profile name: lowercase letters, digits and `-`, 32 characters at most, never `all`.',
  });

export const CreateProfileSchema = z.strictObject(
  { name: ProfileNameSchema, servers: MEMBERS },
  { error: unknownField },
);

export const ProfileNameParamSchema = z.object({
  name: z.string().meta({
    description: 'The Profile name, as written in `profiles`.',
    param: { name: 'name', in: 'path' },
  }),
});

/** A Profile as the file holds it. */
export const StoredProfileSchema = z.object({ servers: z.array(z.string()) });
export type StoredProfile = z.infer<typeof StoredProfileSchema>;

export const ProfilesListSchema = z.object({
  profiles: z.array(
    z.object({
      name: z.string(),
      servers: z.array(z.string()),
      etag: z.string().meta({
        description: 'The ETag a write to this Profile must send as If-Match.',
      }),
    }),
  ),
});
export type ProfilesList = z.infer<typeof ProfilesListSchema>;

const etagHeaders = z.object({
  etag: z.string().meta({
    description:
      'Fingerprint of the Profile: change it, and a write is refused.',
  }),
});

const stored = (description: string) => ({
  description,
  headers: etagHeaders,
  content: { 'application/json': { schema: StoredProfileSchema } },
});

const notFound = errorResponse('No such Profile');

export const listProfilesRoute = {
  method: 'get',
  path: '/api/profiles',
  security: [{ bearer: [] }],
  responses: {
    200: {
      description: 'The Profiles of the file, each with its ETag.',
      content: { 'application/json': { schema: ProfilesListSchema } },
    },
    401: unauthorized,
    409: conflict,
  },
} as const satisfies RouteConfig;

export const createProfileRoute = {
  method: 'post',
  path: '/api/profiles',
  security: [{ bearer: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: CreateProfileSchema } },
    },
  },
  responses: {
    201: stored('The Profile is written.'),
    401: unauthorized,
    409: errorResponse(
      'A Profile already has this name, or the Config file is in error',
    ),
    422: invalid,
  },
} as const satisfies RouteConfig;

export const getProfileRoute = {
  method: 'get',
  path: '/api/profiles/{name}',
  security: [{ bearer: [] }],
  request: { params: ProfileNameParamSchema },
  responses: {
    200: stored('The Profile as the file holds it, with its fingerprint.'),
    401: unauthorized,
    404: notFound,
    409: conflict,
  },
} as const satisfies RouteConfig;

export const putProfileRoute = {
  method: 'put',
  path: '/api/profiles/{name}',
  security: [{ bearer: [] }],
  request: {
    params: ProfileNameParamSchema,
    headers: IfMatchHeaderSchema,
    body: {
      required: true,
      content: { 'application/json': { schema: ProfileBodySchema } },
    },
  },
  responses: {
    200: stored('The Profile is replaced.'),
    401: unauthorized,
    404: notFound,
    409: conflict,
    412: changed,
    422: invalid,
    428: required,
  },
} as const satisfies RouteConfig;

export const deleteProfileRoute = {
  method: 'delete',
  path: '/api/profiles/{name}',
  security: [{ bearer: [] }],
  request: { params: ProfileNameParamSchema, headers: IfMatchHeaderSchema },
  responses: {
    204: { description: 'The Profile is gone.' },
    401: unauthorized,
    404: notFound,
    409: conflict,
    412: changed,
    428: required,
  },
} as const satisfies RouteConfig;
