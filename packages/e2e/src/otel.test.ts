import { afterAll, expect, test } from 'bun:test';
import { createServer, type RequestListener, type Server } from 'node:http';
import {
  Client,
  StreamableHTTPClientTransport,
} from '@modelcontextprotocol/client';
import { createClient, stateRoute } from '@umcp/contracts';
import {
  echoMcpServers,
  type RunningBinary,
  SESSION_REVISION,
  serversWithEvent,
  startBinary,
  waitFor,
} from './harness.ts';
import { umcpBin } from './umcp-bin.ts';

// Needs `bun run build` first (test:e2e does it), or UMCP_BIN. Under
// `--compile` a module that the SDK loads by its name is not found: only the
// binary tells whether the export works.

const WITNESS = 'sk-e2e-otel-witness-0123456789';

const running: RunningBinary[] = [];
const servers: Server[] = [];
afterAll(async () => {
  await Promise.all(running.map((binary) => binary.stop()));
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

async function listen(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('port');
  return `http://127.0.0.1:${address.port}`;
}

/**
 * `startBinary` does not check the servers of a `configText`: the tools of each
 * one are listed only once its own Discovery has completed.
 */
async function start(options: {
  configText: string;
  secrets?: Record<string, string>;
}) {
  const { mcpServers } = JSON.parse(options.configText) as {
    mcpServers: Record<string, unknown>;
  };
  const expected = Object.keys(mcpServers);
  const binary = await startBinary(options);
  running.push(binary);
  await waitFor(
    () => {
      const discovered = serversWithEvent(
        binary.output(),
        'discovery.completed',
      );
      return expected.every((name) => discovered.includes(name))
        ? true
        : undefined;
    },
    `the Discovery of ${expected.join(', ')}`,
  );
  return binary;
}

const config = (
  endpoint: string,
  mcpServers: Record<string, unknown>,
  headers?: Record<string, string>,
) => JSON.stringify({ mcpServers, settings: { otel: { endpoint, headers } } });

const AUTHORIZATION = 'Bearer sk-e2e-otel-collector-9876543210';

test('the lines and spans of the binary reach a collector that requires Authorization, the Secrets masked', async () => {
  let received = '';
  let traces = '';
  const endpoint = await listen((request, response) => {
    const authorized = request.headers.authorization === AUTHORIZATION;
    request.on('data', (chunk: Buffer) => {
      if (!authorized) return;
      if (request.url === '/v1/logs') received += chunk.toString();
      if (request.url === '/v1/traces') traces += chunk.toString();
    });
    request.on('end', () => {
      response
        .writeHead(authorized ? 200 : 401, {
          'content-type': 'application/json',
        })
        .end('{}');
    });
  });
  const { command, args } = echoMcpServers.echo;
  const binary = await start({
    secrets: { witness: WITNESS, 'otel/authorization': AUTHORIZATION },
    configText: config(
      endpoint,
      {
        // Prints the Secret of its env on stderr, then is the echo server.
        echo: {
          command: 'sh',
          args: [
            '-c',
            'echo "witness is $WITNESS" >&2; exec "$0" "$@"',
            command,
            ...args,
          ],
          env: { WITNESS: '${secret:witness}' },
        },
      },
      { Authorization: '${secret:otel/authorization}' },
    ),
  });

  const client = new Client(
    { name: 'e2e', version: '1.0.0' },
    SESSION_REVISION,
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${binary.origin}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${binary.token}` } },
    }),
  );
  await client.callTool({ name: 'echo_echo', arguments: { text: 'hi' } });
  await client.close();

  await waitFor(
    () => (received.includes('"tool.call"') ? true : undefined),
    'the tool.call line at the collector',
  );
  // The last lines leave at the stop.
  await binary.stop();

  for (const expected of [
    'gateway.started',
    'server.stderr',
    'witness is «secret:witness»',
    'gateway.stopping',
    '"service.name"',
    '"host.name"',
    '"severityNumber":9',
    '"severityText":"info"',
  ]) {
    expect(received).toContain(expected);
  }
  expect(traces).toContain('"name":"tools/call echo_echo"');
  expect(received).toContain('"traceId"');
  expect(received).not.toContain(WITNESS);
  expect(traces).not.toContain(WITNESS);
  expect(binary.output()).not.toContain(WITNESS);
  expect(received).not.toContain(AUTHORIZATION);
  expect(traces).not.toContain(AUTHORIZATION);
  expect(binary.output()).not.toContain(AUTHORIZATION);
});

test('the trace of a call reaches the API of a Module of the binary', async () => {
  let traces = '';
  const endpoint = await listen((request, response) => {
    request.on('data', (chunk: Buffer) => {
      if (request.url === '/v1/traces') traces += chunk.toString();
    });
    request.on('end', () => {
      response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
  });
  const received: unknown[] = [];
  const api = await listen((request, response) => {
    received.push(request.headers.traceparent);
    response
      .writeHead(200, { 'content-type': 'application/json' })
      .end('{"files":[],"total":0,"page":1}');
  });
  const binary = await start({
    configText: config(endpoint, {
      ...echoMcpServers,
      fs: {
        command: umcpBin(),
        args: ['modules', 'fs'],
        env: { FS_BASE_URL: api, FS_API_KEY: 'sk-e2e-otel-fs-5432109876' },
      },
    }),
  });

  const client = new Client(
    { name: 'e2e', version: '1.0.0' },
    SESSION_REVISION,
  );
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${binary.origin}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${binary.token}` } },
    }),
  );
  await client.callTool({
    name: 'fs_list_directory',
    arguments: { path: '/' },
  });
  await client.close();
  await binary.stop();

  const sent = /^00-([0-9a-f]{32})-([0-9a-f]{16})-01$/.exec(
    String(received[0]),
  );
  expect(traces).toContain(`"traceId":"${sent?.[1]}"`);
  expect(traces).toContain(`"spanId":"${sent?.[2]}"`);
}, 20_000);

const silent: RequestListener = () => {};
/** Answers at once, with a body that never ends. */
const endless: RequestListener = (_request, response) => {
  response.writeHead(200);
  const drip = setInterval(() => response.write(' '), 200);
  response.on('close', () => clearInterval(drip));
};

test.each([
  ['never answers', silent],
  ['never ends its answer', endless],
])(
  'a collector that %s delays neither a call nor the stop',
  async (_name, handler) => {
    const endpoint = await listen(handler);
    const binary = await start({
      configText: config(endpoint, echoMcpServers),
    });
    const client = new Client(
      { name: 'e2e', version: '1.0.0' },
      SESSION_REVISION,
    );
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${binary.origin}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${binary.token}` } },
      }),
    );
    const called = performance.now();
    await client.callTool({ name: 'echo_echo', arguments: { text: 'hi' } });
    expect(performance.now() - called).toBeLessThan(2000);
    await client.close();
    expect(binary.output()).toContain('"event":"tool.call"');

    // 2 s of flush, then what is left of the 3 s of the last send.
    const stopping = performance.now();
    await binary.stop();
    expect(performance.now() - stopping).toBeLessThan(6000);
  },
  20_000,
);

const refusing: RequestListener = (request, response) => {
  request.resume();
  request.on('end', () => response.writeHead(503).end());
};

// What tells the causes apart reads the answers of `node:http`: only the binary
// tells whether it still does once compiled.
test.each([
  ['answers 503', refusing, 'HTTP 503'],
  ['never answers', silent, 'timeout'],
  ['never ends its answer', endless, 'timeout'],
])(
  'the Problem of a collector that %s names it',
  async (_name, handler, cause) => {
    const endpoint = await listen(handler);
    const binary = await start({
      configText: config(endpoint, echoMcpServers),
    });
    await waitFor(
      () =>
        binary.output().includes('"event":"otel.unreachable"')
          ? true
          : undefined,
      'the warn line of the outage',
    );
    const api = createClient({ baseUrl: binary.origin, token: binary.token });
    const { problems } = await api.call(stateRoute);
    expect(
      problems.find((p) => p.code === 'collector_unreachable')?.message,
    ).toBe(`the collector at ${endpoint} is unreachable: ${cause}`);
  },
  20_000,
);
