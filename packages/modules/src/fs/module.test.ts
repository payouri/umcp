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
  traceparent: unknown;
  tracestate: unknown;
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
        traceparent: request.headers.traceparent,
        tracestate: request.headers.tracestate,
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
  test('lists the two read-only tools with both schemas', async () => {
    await withModule(async ({ client }) => {
      const { tools } = await client.listTools();
      expect(tools.map((tool) => tool.name).sort()).toEqual([
        'fs_list_directory',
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
        name: 'fs_list_directory',
        arguments: { path: '/' },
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
        name: 'fs_list_directory',
        arguments: { path: '/' },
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
        name: 'fs_list_directory',
        arguments: { path: '/' },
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
        name: 'fs_list_directory',
        arguments: { path: '/' },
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

describe('the trace of a call', () => {
  const traceparentOf = (traceId: string) =>
    `00-${traceId}-${'b'.repeat(16)}-01`;
  const FIRST = 'a'.repeat(32);
  const SECOND = 'c'.repeat(32);
  const list = (path: string, meta?: Record<string, unknown>) => ({
    name: 'fs_list_directory',
    arguments: { path },
    ...(meta !== undefined && { _meta: meta }),
  });
  const empty = { files: [], total: 0, page: 1 };

  test('goes on to the API, with the tracestate', async () => {
    handler = (_, response) => json(response, 200, empty);
    await withModule(async ({ client }) => {
      await client.callTool(
        list('/', {
          traceparent: traceparentOf(FIRST),
          tracestate: 'vendor=1,other=2',
        }),
      );
      expect(seen[0]?.traceparent).toBe(traceparentOf(FIRST));
      expect(seen[0]?.tracestate).toBe('vendor=1,other=2');
    });
  });

  test.each([
    ['no _meta', undefined],
    ['a traceparent that is none', { traceparent: 'nope' }],
    ['a tracestate alone', { tracestate: 'vendor=1' }],
  ])('adds no header on %s', async (_name, meta) => {
    handler = (_, response) => json(response, 200, empty);
    await withModule(async ({ client }) => {
      const result = await client.callTool(list('/', meta));
      expect(result.isError).toBeFalsy();
      expect(seen[0]?.traceparent).toBeUndefined();
      expect(seen[0]?.tracestate).toBeUndefined();
    });
  });

  test('keeps a tab, which the W3C allows in a tracestate', async () => {
    handler = (_, response) => json(response, 200, empty);
    await withModule(async ({ client }) => {
      await client.callTool(
        list('/', {
          traceparent: traceparentOf(FIRST),
          tracestate: 'vendor=1,\tother=2',
        }),
      );
      expect(seen[0]?.tracestate).toBe('vendor=1,\tother=2');
    });
  });

  test.each([
    ['holds a line break', 'vendor=1\r\nx-api-key: other'],
    ['is not ASCII', 'vendor=é€'],
    ['is not a string', 12],
  ])('drops a tracestate that %s, and calls the API', async (_name, state) => {
    handler = (_, response) => json(response, 200, empty);
    await withModule(async ({ client }) => {
      const result = await client.callTool(
        list('/', { traceparent: traceparentOf(FIRST), tracestate: state }),
      );
      expect(result.isError).toBeFalsy();
      expect(seen[0]?.traceparent).toBe(traceparentOf(FIRST));
      expect(seen[0]?.tracestate).toBeUndefined();
    });
  });

  test('stays with its call when two run at once', async () => {
    const held = new Map<string | undefined, ServerResponse>();
    const both = Promise.withResolvers<void>();
    handler = (request, response) => {
      held.set(request.url, response);
      if (held.size === 2) both.resolve();
    };
    const reject = (path: string) => {
      const response = held.get(`/api/fs/local/list-directory${path}`);
      if (response === undefined) throw new Error(`no request for ${path}`);
      json(response, 401, {});
    };
    await withModule(async ({ client, alerts }) => {
      const first = client.callTool(
        list('/one', { traceparent: traceparentOf(FIRST) }),
      );
      const second = client.callTool(
        list('/two', { traceparent: traceparentOf(SECOND) }),
      );
      await both.promise;
      reject('/two');
      await second;
      reject('/one');
      await first;
      await settle();
      expect(
        Object.fromEntries(
          seen.map((request) => [request.url, request.traceparent]),
        ),
      ).toEqual({
        '/api/fs/local/list-directory/one': traceparentOf(FIRST),
        '/api/fs/local/list-directory/two': traceparentOf(SECOND),
      });
      // The alert of the second call, answered first, names its own trace.
      expect(alerts.map((alert) => alert.data)).toEqual([
        { module: 'fs', reason: 'auth_rejected', trace_id: SECOND },
        { module: 'fs', reason: 'auth_rejected', trace_id: FIRST },
      ]);
    });
  });
});
