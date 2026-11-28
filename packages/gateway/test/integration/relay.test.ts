import { afterEach, describe, expect, test } from 'bun:test';
import { GATEWAY_VERSION } from '../../src/version.ts';
import {
  type Harness,
  startHarness,
  TOKEN,
  TOKEN_NAME,
  URL_MCP,
} from './helpers.ts';

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const echo = { command: 'echo-server', args: [] };

describe('relay of an aggregated stdio server', () => {
  test('a Session lists the tools under their exposed names and calls one', async () => {
    harness = await startHarness({ echo });
    const session = await harness.connect();

    const { tools } = await session.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual(
      [
        // already starts with "echo_": no double prefix
        'echo_twice',
        // "." is replaced with "_"
        'echo_admin_tools_list',
        'echo_client_info',
        'echo_crash',
        'echo_echo',
        'echo_fail',
        'echo_hang',
        'echo_pid',
      ].sort(),
    );

    const result = await session.callTool({
      name: 'echo_echo',
      arguments: { text: 'hello' },
    });
    expect(result.content).toEqual([{ type: 'text', text: 'hello' }]);
  });

  test('the call goes through the original name, by table', async () => {
    harness = await startHarness({ echo });
    const session = await harness.connect();
    const result = await session.callTool({
      name: 'echo_admin_tools_list',
      arguments: {},
    });
    expect(result.content).toEqual([{ type: 'text', text: 'dots' }]);
  });

  test('announces tools with listChanged, and nothing else', async () => {
    harness = await startHarness({ echo });
    const session = await harness.connect();
    expect(session.getServerCapabilities()).toEqual({
      tools: { listChanged: true },
    });
  });

  test('the aggregated server sees the Gateway version as its client', async () => {
    harness = await startHarness({ echo });
    const session = await harness.connect();
    const result = await session.callTool({
      name: 'echo_client_info',
      arguments: {},
    });
    expect(result.content).toEqual([
      {
        type: 'text',
        text: JSON.stringify({
          name: 'umcp-gateway',
          version: GATEWAY_VERSION,
        }),
      },
    ]);
  });

  test('serverInfo carries the version /health reports', async () => {
    harness = await startHarness({ echo });
    const session = await harness.connect();
    expect(session.getServerVersion()).toEqual({
      name: 'umcp',
      version: GATEWAY_VERSION,
    });
  });

  test('serves the 2026-07-28 revision', async () => {
    harness = await startHarness({ echo });
    const session = await harness.connect();
    expect(session.getNegotiatedProtocolVersion()).toBe('2026-07-28');
    const result = await session.callTool({
      name: 'echo_echo',
      arguments: { text: 'hi' },
    });
    expect(result.content).toEqual([{ type: 'text', text: 'hi' }]);
  });

  test.each(['/mcp', '/mcp/solo'])(
    'a 2025-11-25 initialize on %s is refused, and the journal says so',
    async (path) => {
      harness = await startHarness({ echo }, undefined, {
        config: { profiles: { solo: ['echo'] } },
      });
      const response = await harness.gateway.fetch(
        new Request(new URL(path, URL_MCP), {
          method: 'POST',
          headers: {
            authorization: `Bearer ${TOKEN}`,
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-11-25',
              capabilities: {},
              clientInfo: { name: 'old-client', version: '1.0.0' },
            },
          }),
        }),
      );
      expect(response.status).toBe(400);
      const body = (await response.json()) as {
        error?: { code: number; data?: { supported?: string[] } };
      };
      expect(body.error?.code).toBe(-32022);
      expect(body.error?.data?.supported).toEqual(['2026-07-28']);
      expect(
        harness.logs.some(
          (line) =>
            line.event === 'mcp.error' &&
            line.level === 'warn' &&
            String(line.message).includes('2025-11-25'),
        ),
      ).toBe(true);
    },
  );

  test('two Sessions share one process and one client', async () => {
    harness = await startHarness({ echo });
    const first = await harness.connect();
    const second = await harness.connect();
    // The Discovery launched the server once and let it sleep.
    expect(harness.platform.running).toBe(0);
    const launched = harness.platform.spawned.length;

    const pids = await Promise.all(
      [first, second].map((session) =>
        session.callTool({ name: 'echo_pid', arguments: {} }),
      ),
    );
    expect(pids[0]?.content).toEqual(pids[1]?.content);
    expect(harness.platform.spawned).toHaveLength(launched + 1);
    expect(harness.platform.running).toBe(1);
  });

  test('launches the entry as written, with its own env', async () => {
    harness = await startHarness({
      echo: { command: 'echo-server', args: ['-y', 'x@1'], env: { A: 'b' } },
    });
    const [spawned] = harness.platform.spawned;
    expect(spawned?.args).toEqual(['-y', 'x@1']);
    expect(spawned?.env.A).toBe('b');
  });

  test('a tool error comes back as a tool error', async () => {
    harness = await startHarness({ echo });
    const session = await harness.connect();
    const result = await session.callTool({ name: 'echo_fail', arguments: {} });
    expect(result.isError).toBe(true);
  });

  test('an unknown tool is a protocol error', async () => {
    harness = await startHarness({ echo });
    const session = await harness.connect();
    const error = await session
      .callTool({ name: 'echo_nothing', arguments: {} })
      .then(
        () => undefined,
        (caught: unknown) => caught as Error,
      );
    expect(error?.message).toMatch(/Unknown tool/);
  });

  test('a server whose Discovery fails exposes no tool, the others are served', async () => {
    harness = await startHarness({
      echo,
      missing: { command: 'no-such-binary' },
    });
    const session = await harness.connect();
    const { tools } = await session.listTools();
    expect(tools.length).toBeGreaterThan(0);
    expect(tools.every((tool) => tool.name.startsWith('echo_'))).toBe(true);
    expect(
      harness.logs.some(
        (line) =>
          line.event === 'discovery.failed' && line.server === 'missing',
      ),
    ).toBe(true);
  });

  test('a crashed server fails the call with a crashed error, and the next call launches it again', async () => {
    harness = await startHarness({ echo });
    const session = await harness.connect();
    const failures = await Promise.all([
      session.callTool({ name: 'echo_crash', arguments: {} }).then(
        () => undefined,
        (caught: unknown) => caught as Error,
      ),
    ]);
    expect(failures[0]?.message).toMatch(/exited/);
    const again = await session.callTool({
      name: 'echo_echo',
      arguments: { text: 'x' },
    });
    expect(again.content).toEqual([{ type: 'text', text: 'x' }]);
    const lines = harness.logs.filter((line) => line.event === 'tool.call');
    expect(lines.map((line) => line.errorCode)).toEqual(['crashed', undefined]);
  });
});

describe('logs', () => {
  test('one tool.call line per call, with the exposed name and the sizes', async () => {
    harness = await startHarness({ echo });
    const session = await harness.connect();
    await session.callTool({ name: 'echo_echo', arguments: { text: 'hi' } });
    await session.callTool({ name: 'echo_fail', arguments: {} });

    const calls = harness.logs.filter((line) => line.event === 'tool.call');
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({
      level: 'info',
      tool: 'echo_echo',
      server: 'echo',
      outcome: 'ok',
    });
    expect(calls[0]?.argsBytes).toBeGreaterThan(0);
    expect(calls[0]?.resultBytes).toBeGreaterThan(0);
    expect(typeof calls[0]?.durationMs).toBe('number');
    expect(calls[1]).toMatchObject({ outcome: 'tool_error' });
  });

  test('tool.call names the Jeton and never writes the bearer', async () => {
    harness = await startHarness({ echo });
    const session = await harness.connect();
    await session.callTool({ name: 'echo_echo', arguments: { text: 'hi' } });

    const calls = harness.logs.filter((line) => line.event === 'tool.call');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.token).toBe(TOKEN_NAME);
    for (const line of harness.rawLines) {
      expect(line).not.toContain(TOKEN);
    }
  });

  test('every line is one JSON document behind its <N> prefix', async () => {
    harness = await startHarness({ echo });
    expect(harness.rawLines.length).toBeGreaterThan(0);
    for (const line of harness.rawLines) {
      expect(line).toMatch(/^<[3467]>\{.*\}\n$/);
    }
  });
});

describe('guard', () => {
  const request = (headers: Record<string, string>, url = URL_MCP) =>
    new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: '{}',
    });

  test.each([
    [
      'a wrong Host',
      { host: 'evil.example:7337', authorization: `Bearer ${TOKEN}` },
      403,
      'host',
    ],
    [
      'a wrong port in Host',
      { host: '127.0.0.1:1', authorization: `Bearer ${TOKEN}` },
      403,
      'host',
    ],
    [
      'a foreign Origin',
      { origin: 'http://evil.example', authorization: `Bearer ${TOKEN}` },
      403,
      'origin',
    ],
    ['no bearer', {}, 401, 'bearer'],
    ['a wrong bearer', { authorization: 'Bearer nope' }, 401, 'bearer'],
  ])(
    'refuses %s with one warn line',
    async (_name, headers, status, reason) => {
      harness = await startHarness({});
      const before = harness.rawLines.length;
      const response = await harness.gateway.fetch(request(headers));
      expect(response.status).toBe(status);
      const added = harness.logs.slice(before);
      expect(added).toHaveLength(1);
      expect(added[0]).toMatchObject({
        level: 'warn',
        event: 'request.rejected',
        reason,
      });
      expect(harness.rawLines.at(-1)).toStartWith('<4>');
    },
  );

  test('every route goes through the guard, unknown ones included', async () => {
    harness = await startHarness({});
    for (const path of ['/health', '/api/state', '/ui/', '/', '/mcp/all']) {
      const response = await harness.gateway.fetch(
        new Request(`http://127.0.0.1:7337${path}`),
      );
      expect(response.status).toBe(401);
    }
  });

  test('a good request passes, on /mcp and /mcp/', async () => {
    harness = await startHarness({});
    for (const path of ['/mcp', '/mcp/']) {
      const response = await harness.gateway.fetch(
        request(
          { authorization: `Bearer ${TOKEN}` },
          `http://127.0.0.1:7337${path}`,
        ),
      );
      expect(response.status).not.toBe(401);
      expect(response.status).not.toBe(403);
      expect(response.status).not.toBe(404);
    }
  });
});
