import { z } from 'zod';
import type { HttpClient } from '../../http/client.ts';
import type { ToolSpec } from '../../module.ts';
import { listTransfersResponse } from '../schemas.ts';

const inputSchema = z.object({
  filter: z
    .enum(['all', 'active', 'completed', 'stopped', 'error'])
    .default('all')
    .describe('Which transfers to list.'),
});

const outputSchema = z.object({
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

export function listTransfersTool(
  http: HttpClient,
): ToolSpec<typeof inputSchema, typeof outputSchema> {
  return {
    name: 'fs_list_transfers',
    description: 'Lists the transfers of the download client.',
    inputSchema,
    outputSchema,
    run({ filter }) {
      return http.request({
        tool: 'fs_list_transfers',
        method: 'GET',
        path: '/transfer',
        query: { filter },
        schema: listTransfersResponse,
      });
    },
  };
}
