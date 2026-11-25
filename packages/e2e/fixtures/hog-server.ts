import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';

const held: Buffer[] = [];

/** A fake aggregated server that grabs memory on demand, to meet its `memoryMax`. */
const server = new McpServer({ name: 'hog', version: '1.0.0' });
server.registerTool(
  'hold',
  {
    description: 'Allocates and touches this many MiB, and keeps them.',
    inputSchema: z.object({ mib: z.number().int().positive() }),
  },
  ({ mib }) => {
    held.push(Buffer.alloc(mib * 1024 * 1024, 1));
    return { content: [{ type: 'text', text: `holding ${mib}` }] };
  },
);
await server.connect(new StdioServerTransport());
