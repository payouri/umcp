import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';

/** A fake aggregated server, written with the SDK: what a third-party MCP server looks like. */
export function createEchoServer(
  // Under the fake platform the server lives in the test process: it cannot exit.
  crash: () => void = () => process.exit(3),
  instructions?: string,
): McpServer {
  const server = new McpServer(
    { name: 'echo', version: '1.0.0' },
    instructions === undefined ? undefined : { instructions },
  );

  server.registerTool(
    'echo',
    {
      description: 'Returns its text.',
      inputSchema: z.object({ text: z.string() }),
    },
    ({ text }) => ({ content: [{ type: 'text', text }] }),
  );
  server.registerTool(
    'echo_twice',
    {
      description: 'Already starts with the entry name.',
      inputSchema: z.object({ text: z.string() }),
    },
    ({ text }) => ({ content: [{ type: 'text', text: `${text}${text}` }] }),
  );
  server.registerTool(
    'admin.tools.list',
    { description: 'A name with dots.' },
    () => ({ content: [{ type: 'text', text: 'dots' }] }),
  );
  server.registerTool('fail', { description: 'Reports a tool error.' }, () => ({
    isError: true,
    content: [{ type: 'text', text: 'nope' }],
  }));
  server.registerTool(
    'pid',
    { description: 'The process id of this server.' },
    () => ({ content: [{ type: 'text', text: String(process.pid) }] }),
  );
  server.registerTool(
    'crash',
    { description: 'Exits the process, as a crash would.' },
    () => {
      crash();
      return new Promise(() => {});
    },
  );
  server.registerTool(
    'client_info',
    { description: 'The client info the peer sent at initialize.' },
    () => ({
      content: [
        {
          type: 'text',
          text: JSON.stringify(server.server.getClientVersion()),
        },
      ],
    }),
  );
  server.registerTool(
    'hang',
    { description: 'Never answers.' },
    () => new Promise(() => {}),
  );
  return server;
}

if (import.meta.main) {
  await createEchoServer().connect(new StdioServerTransport());
}
