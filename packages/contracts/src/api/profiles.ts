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

const HIDDEN = z.array(z.string().min(1)).meta({
  description:
    'The exposed names (entry prefix included) of the tools the Profile hides. A name listed twice is refused.',
});

const SELECTED = z.record(z.string(), z.array(z.string().min(1))).meta({
  description:
    'The Selection: by member entry, the only tools (exposed names, entry prefix included) the Profile exposes of it. The key must be one of `servers`, and a name listed twice is refused. An entry in `only` ignores its `hide` lines.',
});

/** What Claude Code loads of a server's `instructions` (spec section 7.4). */
export const INSTRUCTIONS_LIMIT = 4096;

const INSTRUCTIONS = z.string().meta({
  description:
    'The `instructions` of the Profile, which replace all the text the Gateway assembles from the Snapshots. The Gateway checks the limit of 4096 characters against the stored value (see the PUT route).',
});

/** The body of a Profile write. Strict: an unknown field is a mistake. */
const unknownField = (issue: { code: string; keys?: string[] }) =>
  issue.code === 'unrecognized_keys'
    ? `unknown field ${issue.keys?.join(', ')}`
    : undefined;

export const ProfileBodySchema = z.strictObject(
  {
    servers: MEMBERS,
    hide: HIDDEN.default([]),
    only: SELECTED.default({}),
    instructions: INSTRUCTIONS.optional(),
  },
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

/** A Profile is created with its servers only: `hide`, `only` and `instructions` come with a PUT. */
export const CreateProfileSchema = z.strictObject(
  { name: ProfileNameSchema, servers: MEMBERS },
  {
    error: (issue) =>
      issue.code === 'unrecognized_keys' && issue.keys?.includes('instructions')
        ? 'unknown field instructions: a Profile gets them by PUT /api/profiles/:name'
        : unknownField(issue),
  },
);

export const ProfileNameParamSchema = z.object({
  name: z.string().meta({
    description: 'The Profile name, as written in `profiles`.',
    param: { name: 'name', in: 'path' },
  }),
});

/** A Profile as the file holds it. */
export const StoredProfileSchema = z.object({
  servers: z.array(z.string()),
  hide: z.array(z.string()),
  only: z.record(z.string(), z.array(z.string())),
  instructions: z.string().optional(),
});
export type StoredProfile = z.infer<typeof StoredProfileSchema>;

export const ProfilesListSchema = z.object({
  profiles: z.array(
    z.object({
      name: z.string(),
      servers: z.array(z.string()),
      hide: z.array(z.string()),
      only: z.record(z.string(), z.array(z.string())),
      instructions: z.string().optional(),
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
  description:
    'Replaces the Profile. `instructions` may not pass 4096 characters when the text is new: a longer value is refused with 422 unless it is identical to the `instructions` the Profile already holds. A text read from the Config can therefore always be written back as it is, and the Gateway still cuts it when it serves it.',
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
