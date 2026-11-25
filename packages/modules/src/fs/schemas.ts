import { z } from 'zod';

// z.object strips what it does not declare: an added upstream field is ignored.

export const listDirectoryResponse = z.object({
  files: z.array(
    z.object({
      name: z.string(),
      isDirectory: z.boolean(),
      size: z.number().nullish(),
      modified: z.number().nullish(),
    }),
  ),
  total: z.number(),
  page: z.number(),
});

export const searchResponse = z.object({
  entries: z.array(
    z.object({
      name: z.string(),
      path: z.string(),
      isDirectory: z.boolean(),
    }),
  ),
  truncated: z.boolean(),
});

export const listTransfersResponse = z.object({
  transfers: z.array(
    z.object({
      id: z.number().optional(),
      name: z.string().optional(),
      status: z.number().optional(),
      progress: z.number().optional(),
      size: z.number().optional(),
    }),
  ),
  total: z.number(),
  state: z.string(),
});

/** The business code of a 4xx body: `code`, when the API sends one. */
export function extractCode(body: unknown): string | undefined {
  if (typeof body === 'object' && body !== null && 'code' in body) {
    const { code } = body;
    if (typeof code === 'string' && code !== '') return code;
  }
  return undefined;
}
