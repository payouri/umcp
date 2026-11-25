import type { ModuleDefinition } from '../module.ts';
import { createModuleServer, registerReadOnlyTool } from '../module.ts';
import { extractCode } from './schemas.ts';
import { listDirectoryTool } from './tools/list-directory.ts';
import { listTransfersTool } from './tools/list-transfers.ts';
import { searchTool } from './tools/search.ts';

const BASE_URL = 'FS_BASE_URL';
const API_KEY = 'FS_API_KEY';

export const fsModule: ModuleDefinition = {
  name: 'fs',
  requiredEnv: [BASE_URL, API_KEY],
  create(env) {
    const { server, http } = createModuleServer({
      name: 'fs',
      instructions:
        'Read-only access to the files and transfers of the file API. driveId defaults to "local".',
      http: {
        baseUrl: env[BASE_URL] ?? '',
        auth: { header: 'x-api-key', value: env[API_KEY] ?? '' },
        extractCode,
      },
    });
    registerReadOnlyTool(server, listDirectoryTool(http));
    registerReadOnlyTool(server, searchTool(http));
    registerReadOnlyTool(server, listTransfersTool(http));
    return server;
  },
};
