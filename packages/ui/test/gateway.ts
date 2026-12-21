import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import {
  createGateway,
  type Gateway,
  type ImageRegistry,
  seedToken,
} from '@umcp/gateway';
import {
  createFakePlatform,
  type FakePlatform,
  type FakePlatformOptions,
  type FakeProgram,
} from '@umcp/platform';
import { urlOf } from './fetch-input.ts';

export const PORT = 7337;
export const TOKEN = 'ui-test-token';
export const TOKEN_NAME = 'navigateur';

/** A server with one tool: enough for a Discovery and a start. */
export const pingProgram: FakeProgram = ({ stdin, stdout }) => {
  const server = new McpServer({ name: 'ping', version: '1.0.0' });
  server.registerTool('ping', { description: 'Answers.' }, () => ({
    content: [{ type: 'text', text: 'pong' }],
  }));
  return server.connect(new StdioServerTransport(stdin, stdout));
};

export interface TestGateway {
  gateway: Gateway;
  platform: FakePlatform;
  dir: string;
  /** Goes to the Gateway without any socket, and notes each request. */
  fetch: typeof fetch;
  requests: string[];
  close(): Promise<void>;
}

/** A Gateway in this process, over a temporary Config, with a Jeton in its Vault. */
export async function startGateway(
  mcpServers: Record<string, unknown>,
  programs: Record<string, FakeProgram> = { 'ping-server': pingProgram },
  options: {
    /** The other top-level keys of the Config: `defaultVersions`, `profiles`. */
    config?: Record<string, unknown>;
    platform?: FakePlatformOptions;
  } = {},
): Promise<TestGateway> {
  const dir = await mkdtemp(join(tmpdir(), 'umcp-ui-'));
  await mkdir(join(dir, 'universal-mcp'), { recursive: true });
  await writeFile(
    join(dir, 'universal-mcp', 'config.jsonc'),
    JSON.stringify({ mcpServers, ...options.config }),
  );
  const platform = createFakePlatform(programs, options.platform);
  const env = {
    XDG_CONFIG_HOME: dir,
    XDG_STATE_HOME: dir,
    XDG_DATA_HOME: dir,
    PATH: '/bin',
  };
  await seedToken(platform, env, TOKEN_NAME, TOKEN);
  const images: ImageRegistry = {
    resolve: () => Promise.reject(new Error('no registry in tests')),
  };
  const gateway = createGateway({
    platform,
    images,
    port: PORT,
    env,
    write: () => {},
    // age's own scrypt cost takes most of a second per export or read.
    scryptWorkFactor: 4,
  });
  await gateway.start();
  await gateway.settled();

  const requests: string[] = [];
  const toGateway = (
    input: Parameters<typeof fetch>[0],
    init?: RequestInit,
  ) => {
    const request = new Request(
      new URL(urlOf(input), `http://127.0.0.1:${PORT}`),
      init,
    );
    requests.push(`${request.method} ${new URL(request.url).pathname}`);
    return gateway.fetch(request);
  };
  return {
    gateway,
    platform,
    dir,
    fetch: Object.assign(toGateway, { preconnect: () => {} }),
    requests,
    async close() {
      await gateway.stop();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
