import type { RouteConfig } from '@hono/zod-openapi';
import { z } from 'zod';
import { SECRET_NAME_PATTERN } from '../config/secrets.ts';
import { ErrorSchema } from './health.ts';

/**
 * What an export holds once `age` opens it: every Secret with its value.
 * `age -d` prints this JSON, so the file stays readable without the Gateway.
 */
export const BackupContentSchema = z.object({
  format: z.literal(1),
  secrets: z.array(
    z.object({
      name: z.string().regex(SECRET_NAME_PATTERN),
      value: z.string(),
    }),
  ),
});
export type BackupContent = z.infer<typeof BackupContentSchema>;

const passphrase = z
  .string()
  .min(1)
  .meta({ description: 'The passphrase of the age file.' });

export const ExportBackupSchema = z.object({ passphrase });

const backupFile = z.string().meta({
  description: 'The `.age` file, base64.',
});

/** The file and its passphrase: what `inspect` reads, and `restore` again. */
export const InspectBackupSchema = z.object({
  file: backupFile,
  passphrase,
});

/** What `restore` does with a Secret the Vault already holds. */
export const BackupChoiceSchema = z.enum(['overwrite', 'keep']);
export type BackupChoice = z.infer<typeof BackupChoiceSchema>;

export const RestoreBackupSchema = InspectBackupSchema.extend({
  choices: z.record(z.string(), BackupChoiceSchema).default({}).meta({
    description:
      'By name, for each Secret the Vault already holds. A conflict without a choice is kept.',
  }),
});
export type RestoreBackup = z.input<typeof RestoreBackupSchema>;

export const BackupInspectionSchema = z.object({
  /** The Secrets of the file, never their values. */
  secrets: z.array(
    z.object({
      name: z.string(),
      /** The Vault already holds a Secret by that name. */
      conflict: z.boolean(),
    }),
  ),
});
export type BackupInspection = z.infer<typeof BackupInspectionSchema>;

export const BackupRestoredSchema = z.object({
  /** Written to the Vault: new Secrets and overwritten ones. */
  written: z.array(z.string()),
  /** Left as they were: the conflicts the operator kept. */
  kept: z.array(z.string()),
});
export type BackupRestored = z.infer<typeof BackupRestoredSchema>;

const errorResponse = (description: string) => ({
  description,
  content: { 'application/json': { schema: ErrorSchema } },
});

const unauthorized = errorResponse('Missing or unknown bearer');
const unavailable = errorResponse(
  'The Vault cannot be read: the master key does not open it',
);
const unreadable = errorResponse(
  'The file is not an age file, the passphrase does not open it, or its content is not a backup',
);

export const exportBackupRoute = {
  method: 'post',
  path: '/api/backup/export',
  security: [{ bearer: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: ExportBackupSchema } },
    },
  },
  responses: {
    200: {
      description:
        'The `umcp-secrets-<date>.age` file: age in passphrase mode, the names and values of every Secret.',
      content: {
        'application/octet-stream': {
          schema: z.string().meta({ format: 'binary' }),
        },
      },
    },
    401: unauthorized,
    422: errorResponse('The body is not valid'),
    503: unavailable,
  },
} as const satisfies RouteConfig;

export const inspectBackupRoute = {
  method: 'post',
  path: '/api/backup/inspect',
  security: [{ bearer: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: InspectBackupSchema } },
    },
  },
  responses: {
    200: {
      description:
        'The names in the file and which ones the Vault holds already. Nothing is kept on the server.',
      content: { 'application/json': { schema: BackupInspectionSchema } },
    },
    401: unauthorized,
    422: unreadable,
    503: unavailable,
  },
} as const satisfies RouteConfig;

export const restoreBackupRoute = {
  method: 'post',
  path: '/api/backup/restore',
  security: [{ bearer: [] }],
  request: {
    body: {
      required: true,
      content: { 'application/json': { schema: RestoreBackupSchema } },
    },
  },
  responses: {
    200: {
      description:
        'The Secrets are written. The entries that reference an overwritten Secret restart on the next call.',
      content: { 'application/json': { schema: BackupRestoredSchema } },
    },
    401: unauthorized,
    422: unreadable,
    503: unavailable,
  },
} as const satisfies RouteConfig;
