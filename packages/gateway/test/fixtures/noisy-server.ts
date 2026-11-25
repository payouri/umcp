import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { createEchoServer } from './echo-server.ts';

/** A log line, as a server whose logger writes to stdout would print it. */
const LOG_LINE = `${JSON.stringify({ level: 'info', msg: 'ready' })}\n`;

/** The echo server, with a logger that writes JSON lines on stdout. */
const server = createEchoServer();
server.registerTool(
  'noise',
  { description: 'Writes a log line on stdout, then answers.' },
  () => {
    process.stdout.write(LOG_LINE);
    return { content: [{ type: 'text', text: 'after noise' }] };
  },
);
server.registerTool(
  'flood',
  { description: 'Writes more than the read buffer holds, without a newline.' },
  () => {
    process.stdout.write('x'.repeat(11 * 1024 * 1024));
    return new Promise(() => {});
  },
);

process.stdout.write(LOG_LINE);
await server.connect(new StdioServerTransport());
