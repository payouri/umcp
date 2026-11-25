import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Client,
  type ClientOptions,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import {
  createFakePlatform,
  type FakePlatform,
  type FakeProgram,
} from '@umcp/platform';
import { createGateway, type Gateway } from '../../src/index.ts';
import { createEchoServer } from '../fixtures/echo-server.ts';

export const PORT = 7337;
export const TOKEN = 'test-token';
export const URL_MCP = `http://127.0.0.1:${PORT}/mcp`;

export interface Harness {
  gateway: Gateway;
  platform: FakePlatform;
  /** Parsed JSON lines the Gateway wrote on stdout. */
  logs: Array<Record<string, unknown>>;
  rawLines: string[];
  /** A real MCP client, connected through the Gateway without any socket. */
  connect(options?: ClientOptions): Promise<Client>;
  close(): Promise<void>;
}

/** The fake process: the echo fixture served over the fake pipes. */
export const echoProgram: FakeProgram = ({ stdin, stdout, exit }) =>
  createEchoServer(() => exit(3)).connect(
    new StdioServerTransport(stdin, stdout),
  );

export async function startHarness(
  mcpServers: Record<string, unknown>,
  programs = { 'echo-server': echoProgram },
): Promise<Harness> {
  const dir = await mkdtemp(join(tmpdir(), 'umcp-it-'));
  await mkdir(join(dir, 'universal-mcp'), { recursive: true });
  await writeFile(
    join(dir, 'universal-mcp', 'config.jsonc'),
    JSON.stringify({ mcpServers }),
  );

  const platform = createFakePlatform(programs);
  const rawLines: string[] = [];
  const gateway = createGateway({
    platform,
    port: PORT,
    env: { XDG_CONFIG_HOME: dir, UMCP_TOKEN: TOKEN, PATH: '/bin' },
    write: (line) => rawLines.push(line),
  });
  await gateway.start();

  const clients: Client[] = [];
  return {
    gateway,
    platform,
    rawLines,
    get logs() {
      return rawLines.map(
        (line) => JSON.parse(line.slice(3)) as Record<string, unknown>,
      );
    },
    async connect(options) {
      const client = new Client(
        { name: 'test-session', version: '1.0.0' },
        options,
      );
      await client.connect(
        new StreamableHTTPClientTransport(new URL(URL_MCP), {
          fetch: (input, init) => gateway.fetch(new Request(input, init)),
          requestInit: { headers: { Authorization: `Bearer ${TOKEN}` } },
        }),
      );
      clients.push(client);
      return client;
    },
    async close() {
      await Promise.all(clients.map((client) => client.close()));
      await gateway.stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
