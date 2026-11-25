import { z } from 'zod';
import type { HttpClient } from '../../http/client.ts';
import type { ToolSpec } from '../../module.ts';
import { directoryPathInput, driveIdInput } from '../path-input.ts';
import { listDirectoryResponse } from '../schemas.ts';

const inputSchema = z.object({
  driveId: driveIdInput
    .default('local')
    .describe('Drive to read. Defaults to the local Drive.'),
  path: directoryPathInput.describe(
    'Directory to list, such as "/" or "/media/notes".',
  ),
});

const outputSchema = z.object({
  files: z.array(
    z.object({
      name: z.string(),
      path: z.string(),
      type: z.enum(['file', 'directory']),
      size: z.number().nullable(),
      modified: z.number().nullable(),
    }),
  ),
  total: z.number(),
  page: z.number(),
});

/** Each segment is encoded, the separators between them are not. */
function encodePath(path: string): string {
  return path
    .split('/')
    .filter((segment) => segment !== '')
    .map(encodeURIComponent)
    .join('/');
}

export function listDirectoryTool(
  http: HttpClient,
): ToolSpec<typeof inputSchema, typeof outputSchema> {
  return {
    name: 'fs_list_directory',
    description: 'Lists the files and directories of one directory.',
    inputSchema,
    outputSchema,
    async run({ driveId, path }) {
      const encoded = encodePath(path);
      const response = await http.request({
        tool: 'fs_list_directory',
        method: 'GET',
        path: `/fs/${encodeURIComponent(driveId)}/list-directory/${encoded}`,
        schema: listDirectoryResponse,
      });
      const parent = path.replace(/\/+$/, '');
      return {
        files: response.files.map((file) => ({
          name: file.name,
          path: `${parent}/${file.name}`.replace(/^\/*/, '/'),
          type: file.isDirectory ? ('directory' as const) : ('file' as const),
          size: file.size ?? null,
          modified: file.modified ?? null,
        })),
        total: response.total,
        page: response.page,
      };
    },
  };
}
