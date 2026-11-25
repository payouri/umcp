import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from 'bun:test';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { findModule, registry } from '../registry.ts';

interface Seen {
  method: string;
  url: string;
  apiKey: string | undefined;
  body: string;
}

type Handler = (
  request: Seen,
  response: ServerResponse,
) => void | Promise<void>;

let fake: Server;
let baseUrl = '';
let handler: Handler = (_, response) => {
  response.writeHead(500).end();
};
const seen: Seen[] = [];

function json(response: ServerResponse, status: number, body: unknown): void {
  response
    .writeHead(status, { 'content-type': 'application/json' })
    .end(JSON.stringify(body));
}

beforeAll(async () => {
  fake = createServer((request: IncomingMessage, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const entry: Seen = {
        method: request.method ?? '',
        url: request.url ?? '',
        apiKey: request.headers['x-api-key'] as string | undefined,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      seen.push(entry);
      void handler(entry, response);
    });
  });
  await new Promise<void>((resolve) => fake.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/api`;
});
afterAll(() => {
  fake.close();
});
afterEach(() => {
  seen.length = 0;
});

interface Alert {
  logger?: string;
  level: string;
  data: unknown;
}

async function connect(
  env: Record<string, string> = {
    FS_BASE_URL: baseUrl,
    FS_API_KEY: 'secret-key',
  },
): Promise<{ client: Client; alerts: Alert[]; close: () => Promise<void> }> {
  const definition = findModule('fs');
  if (definition === undefined) throw new Error('fs is not registered');
  const server = definition.create(env);
  const client = new Client({ name: 'test', version: '1.0.0' });
  const alerts: Alert[] = [];
  client.setNotificationHandler('notifications/message', (notification) => {
    alerts.push(notification.params);
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  return { client, alerts, close: () => client.close() };
}

async function withModule(
  run: (module: Awaited<ReturnType<typeof connect>>) => Promise<void>,
): Promise<void> {
  const module = await connect();
  try {
    await run(module);
  } finally {
    await module.close();
  }
}

/** Notifications travel on their own; give them a turn to arrive. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe('registry', () => {
  test('declares fs with its variables', () => {
    expect(registry.fs?.name).toBe('fs');
    expect(registry.fs?.requiredEnv).toEqual(['FS_BASE_URL', 'FS_API_KEY']);
  });

  test('knows nothing about an unknown name', () => {
    expect(findModule('nope')).toBeUndefined();
    expect(findModule('constructor')).toBeUndefined();
  });
});

describe('tools', () => {
  test('lists the three read-only tools with both schemas', async () => {
    await withModule(async ({ client }) => {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        'fs_list_directory',
        'fs_list_transfers',
        'fs_search',
      ]);
      for (const tool of tools) {
        expect(tool.annotations?.readOnlyHint).toBe(true);
        expect(tool.inputSchema.type).toBe('object');
        expect(tool.outputSchema?.type).toBe('object');
      }
    });
  });

  test('fs_list_directory encodes the path, defaults the drive, sends the key', async () => {
    handler = (_, response) =>
      json(response, 200, {
        files: [
          {
            id: 'a',
            name: 'a b.txt',
            size: 12,
            modified: 1000,
            permissions: 644,
            isDirectory: false,
            mimeType: 'text/plain',
          },
          { id: 'b', name: 'sub', modified: null, isDirectory: true },
        ],
        total: 2,
        page: 1,
        totalPages: 1,
        unreadableCount: 0,
        addedUpstream: true,
      });
    await withModule(async ({ client }) => {
      const result = await client.callTool({
        name: 'fs_list_directory',
        arguments: { path: '/media/mes notes' },
      });
      expect(seen[0]).toMatchObject({
        method: 'GET',
        url: '/api/fs/local/list-directory/media/mes%20notes',
        apiKey: 'secret-key',
      });
      const expected = {
        files: [
          {
            name: 'a b.txt',
            path: '/media/mes notes/a b.txt',
            type: 'file',
            size: 12,
            modified: 1000,
          },
          {
            name: 'sub',
            path: '/media/mes notes/sub',
            type: 'directory',
            size: null,
            modified: null,
          },
        ],
        total: 2,
        page: 1,
      };
      expect(result.isError).toBeFalsy();
      expect(result.structuredContent).toEqual(expected);
      expect(result.content).toEqual([
        { type: 'text', text: JSON.stringify(expected) },
      ]);
    });
  });

  test('fs_list_directory and fs_search refuse dot segments', async () => {
    handler = (_, response) => json(response, 200, {});
    await withModule(async ({ client }) => {
      const calls = [
        ['fs_list_directory', { path: '/../../../../admin/users' }],
        ['fs_list_directory', { path: '/a/%2e%2E/b' }],
        ['fs_list_directory', { driveId: '..', path: '/' }],
        ['fs_search', { driveId: '..', search: 'x' }],
      ] as const;
      for (const [name, args] of calls) {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError).toBe(true);
      }
      expect(seen).toEqual([]);
    });
  });

  test('fs_search posts its input in the body', async () => {
    handler = (_, response) =>
      json(response, 200, {
        entries: [{ name: 'x.txt', path: '/m/x.txt', isDirectory: false }],
        truncated: false,
      });
    await withModule(async ({ client }) => {
      const result = await client.callTool({
        name: 'fs_search',
        arguments: { driveId: 'd1', search: 'x', limit: 5 },
      });
      expect(seen[0]?.method).toBe('POST');
      expect(seen[0]?.url).toBe('/api/fs/d1/search-fs');
      expect(JSON.parse(seen[0]?.body ?? '')).toEqual({
        search: 'x',
        limit: 5,
      });
      expect(result.structuredContent).toEqual({
        entries: [{ name: 'x.txt', path: '/m/x.txt', type: 'file' }],
        truncated: false,
      });
    });
  });

  test('fs_list_transfers passes the filter', async () => {
    handler = (_, response) =>
      json(response, 200, {
        transfers: [{ id: 1, name: 't', progress: 0.5, other: 1 }],
        total: 1,
        state: 'configured',
      });
    await withModule(async ({ client }) => {
      const result = await client.callTool({
        name: 'fs_list_transfers',
        arguments: { filter: 'active' },
      });
      expect(seen[0]?.url).toBe('/api/transfer?filter=active');
      expect(result.structuredContent).toEqual({
        transfers: [{ id: 1, name: 't', progress: 0.5 }],
        total: 1,
        state: 'configured',
      });
    });
  });
});

describe('failures', () => {
  test('a business error stays with the Session, with the API code', async () => {
    handler = (_, response) =>
      json(response, 400, { code: 'drive_ambiguous_path', message: 'two' });
    await withModule(async ({ client, alerts }) => {
      const result = await client.callTool({
        name: 'fs_list_directory',
        arguments: { path: '/' },
      });
      await settle();
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([
        { type: 'text', text: 'drive_ambiguous_path: two' },
      ]);
      expect(alerts).toEqual([]);
    });
  });

  test('a 4xx without code becomes http_<status>', async () => {
    handler = (_, response) => json(response, 404, { message: 'gone' });
    await withModule(async ({ client, alerts }) => {
      const result = await client.callTool({
        name: 'fs_list_transfers',
        arguments: {},
      });
      await settle();
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain('http_404');
      expect(alerts).toEqual([]);
    });
  });

  test('401 is auth_rejected: error result and alert', async () => {
    handler = (_, response) => json(response, 401, { code: 'nope' });
    await withModule(async ({ client, alerts }) => {
      const result = await client.callTool({
        name: 'fs_list_transfers',
        arguments: {},
      });
      await settle();
      expect(result.isError).toBe(true);
      expect(alerts).toEqual([
        {
          level: 'error',
          logger: 'fs',
          data: { module: 'fs', reason: 'auth_rejected' },
        },
      ]);
    });
  });

  test('5xx is upstream_error', async () => {
    handler = (_, response) => json(response, 503, {});
    await withModule(async ({ client, alerts }) => {
      const result = await client.callTool({
        name: 'fs_list_transfers',
        arguments: {},
      });
      await settle();
      expect(result.isError).toBe(true);
      expect(alerts[0]?.data).toEqual({
        module: 'fs',
        reason: 'upstream_error',
      });
    });
  });

  test('a refused connection is unreachable', async () => {
    const closed = createServer();
    await new Promise<void>((resolve) =>
      closed.listen(0, '127.0.0.1', resolve),
    );
    const port = (closed.address() as AddressInfo).port;
    await new Promise((resolve) => closed.close(resolve));
    const module = await connect({
      FS_BASE_URL: `http://127.0.0.1:${port}`,
      FS_API_KEY: 'k',
    });
    try {
      const result = await module.client.callTool({
        name: 'fs_list_transfers',
        arguments: {},
      });
      await settle();
      expect(result.isError).toBe(true);
      expect(module.alerts[0]?.data).toEqual({
        module: 'fs',
        reason: 'unreachable',
      });
    } finally {
      await module.close();
    }
  });

  test('contract_mismatch names the path, not the response', async () => {
    handler = (_, response) =>
      json(response, 200, {
        files: [{ name: 'x', isDirectory: 'yes-please-secret' }],
        total: 1,
        page: 1,
      });
    await withModule(async ({ client, alerts }) => {
      const result = await client.callTool({
        name: 'fs_list_directory',
        arguments: { path: '/' },
      });
      await settle();
      expect(result.isError).toBe(true);
      const text = JSON.stringify(result.content);
      expect(text).toContain('files.0.isDirectory');
      expect(text).not.toContain('yes-please-secret');
      expect(alerts[0]?.data).toEqual({
        module: 'fs',
        reason: 'contract_mismatch',
        tool: 'fs_list_directory',
      });
    });
  });
});
