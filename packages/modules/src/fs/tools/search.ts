import { z } from 'zod';
import type { HttpClient } from '../../http/client.ts';
import type { ToolSpec } from '../../module.ts';
import { driveIdInput } from '../path-input.ts';
import { searchResponse } from '../schemas.ts';

const inputSchema = z.object({
  driveId: driveIdInput
    .default('local')
    .describe('Drive to search. Defaults to the local Drive.'),
  search: z.string().min(1).max(255).describe('Text to look for in names.'),
  fromPath: z.string().optional().describe('Directory to search from.'),
  limit: z.number().int().positive().max(100).optional(),
  includeDirectories: z.boolean().optional(),
});

const outputSchema = z.object({
  entries: z.array(
    z.object({
      name: z.string(),
      path: z.string(),
      type: z.enum(['file', 'directory']),
    }),
  ),
  truncated: z.boolean(),
});

export function searchTool(
  http: HttpClient,
): ToolSpec<typeof inputSchema, typeof outputSchema> {
  return {
    name: 'fs_search',
    description: 'Searches files by name, from a directory down.',
    inputSchema,
    outputSchema,
    async run({ driveId, ...body }) {
      const response = await http.request({
        tool: 'fs_search',
        method: 'POST',
        path: `/fs/${encodeURIComponent(driveId)}/search-fs`,
        body,
        schema: searchResponse,
      });
      return {
        entries: response.entries.map((entry) => ({
          name: entry.name,
          path: entry.path,
          type: entry.isDirectory ? ('directory' as const) : ('file' as const),
        })),
        truncated: response.truncated,
      };
    },
  };
}
