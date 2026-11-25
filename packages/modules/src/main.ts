import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import type { ModuleDefinition } from './module.ts';

/** Runs one Module over stdio until the Gateway closes the pipe. */
export async function serveModule(
  definition: ModuleDefinition,
  env: Readonly<Record<string, string>>,
): Promise<void> {
  const server = definition.create(env);
  const closed = new Promise<void>((resolve) => {
    server.server.onclose = resolve;
  });
  await server.connect(new StdioServerTransport());
  await closed;
}
