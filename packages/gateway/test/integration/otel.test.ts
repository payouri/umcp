import { afterEach, describe, expect, test } from 'bun:test';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { findModule } from '@umcp/modules';
import type { FakeProgram } from '@umcp/platform';
import { z } from 'zod';
import { RETRY_DELAY_MS, SEND_DELAY_MS } from '../../src/otel/export-queue.ts';
import { GATEWAY_VERSION } from '../../src/version.ts';
import {
  createRelaySpy,
  type RelayServerSpy,
  relayProgram,
} from '../fixtures/relay-server.ts';
import {
  editConfig,
  type Harness,
  PORT,
  startHarness,
  TOKEN,
} from './helpers.ts';

const Value = z.object({
  stringValue: z.string().optional(),
  intValue: z.coerce.number().optional(),
  doubleValue: z.number().optional(),
});
const Attribute = z.object({ key: z.string(), value: Value });
const Payload = z.object({
  resourceLogs: z.array(
    z.object({
      resource: z.object({ attributes: z.array(Attribute) }),
      scopeLogs: z.array(
        z.object({
          logRecords: z.array(
            z.object({
              timeUnixNano: z.string(),
              severityNumber: z.number(),
              severityText: z.string(),
              body: Value,
              attributes: z.array(Attribute),
              traceId: z.string().optional(),
              spanId: z.string().optional(),
            }),
          ),
        }),
      ),
    }),
  ),
});
const Traces = z.object({
  resourceSpans: z.array(
    z.object({
      scopeSpans: z.array(
        z.object({
          spans: z.array(
            z.object({
              traceId: z.string(),
              spanId: z.string(),
              parentSpanId: z.string().optional(),
              name: z.string(),
              kind: z.number(),
              startTimeUnixNano: z.string(),
              endTimeUnixNano: z.string(),
              attributes: z.array(Attribute),
              status: z.object({ code: z.number().optional() }),
            }),
          ),
        }),
      ),
    }),
  ),
});

const flat = (attributes: z.infer<typeof Attribute>[]) =>
  Object.fromEntries(
    attributes.map(({ key, value }) => [
      key,
      value.stringValue ?? value.intValue ?? value.doubleValue,
    ]),
  );

/**
 * A fake collector: the OTLP/HTTP requests it took, decoded. With `expected`,
 * it takes only those that carry that `Authorization`.
 */
async function startCollector(expected?: { authorization: string }, port = 0) {
  // The status of the next answers, then 200.
  const statuses: number[] = [];
  // The status of every answer on a path, while it is there.
  const failing = new Map<string, number>();
  const failed: string[] = [];
  const paths: string[] = [];
  const bodies: string[] = [];
  const authorizations: Array<string | undefined> = [];
  const refused: Array<string | undefined> = [];
  const headers: IncomingHttpHeaders[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => {
      body += chunk.toString();
    });
    request.on('end', () => {
      const { authorization } = request.headers;
      if (expected !== undefined && authorization !== expected.authorization) {
        refused.push(authorization);
        response.writeHead(401).end();
        return;
      }
      const path = request.url ?? '';
      const status = failing.get(path) ?? statuses.shift() ?? 200;
      if (status === 200) {
        authorizations.push(authorization);
        headers.push(request.headers);
        paths.push(path);
        bodies.push(body);
      } else failed.push(path);
      response
        .writeHead(status, { 'content-type': 'application/json' })
        .end('{}');
    });
  });
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('port');
  const sentTo = (path: string) =>
    bodies
      .filter((_body, index) => paths[index] === path)
      .map((body) => JSON.parse(body) as unknown);
  const payloads = () =>
    sentTo('/v1/logs').flatMap((body) => Payload.parse(body).resourceLogs);
  return {
    endpoint: `http://127.0.0.1:${address.port}`,
    port: address.port,
    statuses,
    failing,
    failed,
    paths,
    authorizations,
    refused,
    headers,
    headersTo: (path: string) =>
      headers.filter((_headers, index) => paths[index] === path),
    text: () => bodies.join(''),
    resources: () => payloads().map((p) => flat(p.resource.attributes)),
    records: () =>
      payloads().flatMap((p) =>
        p.scopeLogs.flatMap((scope) =>
          scope.logRecords.map((record) => ({
            ...record,
            fields: flat(record.attributes),
          })),
        ),
      ),
    spans: () =>
      sentTo('/v1/traces')
        .flatMap((body) => Traces.parse(body).resourceSpans)
        .flatMap((resource) => resource.scopeSpans)
        .flatMap((scope) => scope.spans)
        .map((span) => ({ ...span, fields: flat(span.attributes) })),
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

type Collector = Awaited<ReturnType<typeof startCollector>>;

const echo = { command: 'echo-server', args: [] };

let harness: Harness | undefined;
const collectors: Collector[] = [];
afterEach(async () => {
  await harness?.close();
  harness = undefined;
  await Promise.all(collectors.splice(0).map((c) => c.close()));
});

const ours = () => harness as Harness;

async function collector(expected?: { authorization: string }, port?: number) {
  const made = await startCollector(expected, port);
  collectors.push(made);
  return made;
}

const events = (from: Collector) =>
  from.records().map((r) => r.body.stringValue);

/** Plays the delay of a batch until the collector holds what is expected. */
async function until(done: () => boolean) {
  for (let i = 0; i < 300; i++) {
    if (done()) return;
    await ours().platform.advance(SEND_DELAY_MS);
    await sleep(10);
  }
  throw new Error('the collector did not receive what was expected');
}

async function call(text: string) {
  const session = await ours().connect();
  await session.callTool({ name: 'echo_echo', arguments: { text } });
}

const settingsOf = (endpoint: string) => ({ otel: { endpoint } });

describe('settings.otel', () => {
  test('sends each line of stdout, with its date, level, fields and resource', async () => {
    const otel = await collector();
    harness = await startHarness({ echo }, undefined, {
      settings: settingsOf(otel.endpoint),
    });
    await call('hi');
    await until(() => events(otel).includes('tool.call'));

    // The span of the call leaves apart, before or after its lines.
    expect(otel.paths).toContain('/v1/logs');
    expect(events(otel)).toEqual(ours().logs.map((line) => String(line.event)));
    const line = ours().logs.find((l) => l.event === 'tool.call');
    const record = otel.records().find((r) => r.fields.event === 'tool.call');
    expect(record).toMatchObject({ severityNumber: 9, severityText: 'info' });
    expect(Number(BigInt(record?.timeUnixNano ?? 0) / 1_000_000n)).toBe(
      Date.parse(String(line?.ts)),
    );
    const { ts: _ts, level: _level, ...fields } = line ?? {};
    expect<unknown>(record?.fields).toEqual(fields);
    expect(otel.resources()[0]).toEqual({
      'service.name': 'umcp',
      'service.version': GATEWAY_VERSION,
      'host.name': hostname(),
    });
  });

  test('follows logLevel', async () => {
    const otel = await collector();
    harness = await startHarness({ echo }, undefined, {
      settings: { ...settingsOf(otel.endpoint), logLevel: 'warn' },
    });
    const session = await ours().connect();
    await session.callTool({ name: 'echo_echo', arguments: { text: 'hi' } });
    await session.callTool({ name: 'nope', arguments: {} }).catch(() => {});
    await until(() => otel.records().length > 0);
    expect(otel.records().map((r) => r.severityText)).toEqual(['warn']);
  });

  test('sends the payloads of --log-payloads, masked, and the Problem says so', async () => {
    const otel = await collector();
    harness = await startHarness({ echo }, undefined, {
      logPayloads: true,
      settings: { ...settingsOf(otel.endpoint), logLevel: 'debug' },
    });
    await ours().gateway.fetch(
      new Request(`http://127.0.0.1:${PORT}/api/secrets/known`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${TOKEN}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ value: 'sk-otel-witness-1' }),
      }),
    );
    await call(`sk-otel-witness-1 ${'x'.repeat(8000)}`);
    await until(() => events(otel).includes('tool.call'));

    const start = otel
      .records()
      .find((r) => r.fields.event === 'tool.call.start');
    expect(start?.fields.args).toContain('«secret:known»');
    expect(start?.fields.args).toContain('…[truncated]');
    expect(otel.text()).not.toContain('sk-otel-witness-1');
    expect(
      ours()
        .gateway.problems()
        .find((p) => p.code === 'payloads_logged')?.message,
    ).toContain('sent to the collector');
  });

  test('is added, changed and removed without a restart', async () => {
    const first = await collector();
    const second = await collector();
    harness = await startHarness({ echo });

    await editConfig(ours(), {
      mcpServers: { echo },
      settings: settingsOf(first.endpoint),
    });
    await until(() => events(first).includes('config.reloaded'));
    // Nothing of before the key was there is sent.
    expect(events(first)).not.toContain('gateway.started');

    await editConfig(ours(), {
      mcpServers: { echo },
      settings: settingsOf(second.endpoint),
    });
    await until(() => events(second).includes('config.reloaded'));

    await editConfig(ours(), { mcpServers: { echo } });
    const sent = [first.records().length, second.records().length];
    await call('after');
    await ours().platform.advance(10 * SEND_DELAY_MS);
    await sleep(50);
    expect([first.records().length, second.records().length]).toEqual(sent);
  });

  test('sends what waits when the Gateway stops', async () => {
    const otel = await collector();
    harness = await startHarness({ echo }, undefined, {
      settings: settingsOf(otel.endpoint),
    });
    await ours().gateway.stop('SIGTERM');
    expect(events(otel)).toContain('gateway.stopping');
  });

  test.each([
    ['not a URL', { endpoint: 'collector' }],
    ['another protocol', { endpoint: 'grpc://127.0.0.1:4317' }],
    ['no endpoint', {}],
  ])('discards an invalid value with its Problem: %s', async (_name, otel) => {
    harness = await startHarness({ echo }, undefined, { settings: { otel } });
    const problem = ours()
      .gateway.problems()
      .find((p) => p.code === 'setting_discarded');
    expect(problem?.message).toStartWith('settings.otel: endpoint:');
  });

  test('raises a Problem for an unknown key of otel', async () => {
    const otel = await collector();
    harness = await startHarness({ echo }, undefined, {
      settings: { otel: { endpoint: otel.endpoint, protocol: 'grpc' } },
    });
    expect(
      ours()
        .gateway.problems()
        .map((p) => p.message),
    ).toContain('unknown key settings.otel.protocol, ignored');
  });
});

const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const PARENT_ID = 'b7ad6b7169203331';
const TRACEPARENT = `00-${TRACE_ID}-${PARENT_ID}-01`;
/** `SPAN_KIND_SERVER` and `STATUS_CODE_ERROR` of OTLP. */
const SERVER_KIND = 2;
const ERROR_STATUS = 2;

const callLines = () =>
  ours().logs.filter((line) => line.event === 'tool.call');

async function tracedHarness(extra: Record<string, unknown> = {}) {
  const otel = await collector();
  harness = await startHarness({ echo }, undefined, {
    logPayloads: true,
    settings: { ...settingsOf(otel.endpoint), logLevel: 'debug', ...extra },
  });
  return otel;
}

describe('the span of a tool call', () => {
  test('covers the call, with the fields of its tool.call line', async () => {
    const otel = await tracedHarness();
    const before = Date.now();
    await call('hi');
    const after = Date.now();
    await until(() => otel.spans().length > 0);

    const [span, ...others] = otel.spans();
    expect(others).toEqual([]);
    expect(span?.name).toBe('tools/call echo_echo');
    expect(span?.kind).toBe(SERVER_KIND);
    expect(span?.status.code ?? 0).toBe(0);
    expect(span?.parentSpanId).toBeUndefined();

    const [line] = callLines();
    const {
      ts: _ts,
      level: _level,
      event: _event,
      traceId,
      spanId,
      ...fields
    } = line ?? {};
    expect<unknown>(span?.fields).toEqual(fields);
    expect<unknown>([span?.traceId, span?.spanId]).toEqual([traceId, spanId]);

    const millis = (nanos = '0') => Number(BigInt(nanos) / 1_000_000n);
    const start = millis(span?.startTimeUnixNano);
    expect(start).toBeGreaterThanOrEqual(before);
    expect(start).toBeLessThanOrEqual(after);
    expect(millis(span?.endTimeUnixNano) - start).toBe(
      Number(line?.durationMs),
    );
  });

  test('is named by the three lines of the call, on stdout and in OTLP', async () => {
    const otel = await tracedHarness();
    await call('hi');
    await until(
      () =>
        otel.spans().length > 0 && events(otel).includes('tool.call.result'),
    );

    const [span] = otel.spans();
    const ids = { traceId: span?.traceId, spanId: span?.spanId };
    expect(ids.traceId).toMatch(/^[0-9a-f]{32}$/);
    for (const event of ['tool.call.start', 'tool.call', 'tool.call.result']) {
      expect(ours().logs.find((line) => line.event === event)).toMatchObject(
        ids,
      );
      expect(
        otel.records().find((r) => r.body.stringValue === event),
      ).toMatchObject(ids);
    }
    expect(
      otel.records().find((r) => r.body.stringValue === 'gateway.started')
        ?.traceId ?? '',
    ).toBe('');
  });

  test.each([
    ['echo_fail', 'tool_error'],
    ['echo_nothing', 'protocol_error'],
    ['echo_crash', 'gateway_error'],
  ])('is in error when %s ends in %s', async (name, outcome) => {
    const otel = await tracedHarness();
    const session = await ours().connect();
    await session.callTool({ name, arguments: {} }).catch(() => {});
    await until(() => otel.spans().length > 0);
    expect(otel.spans()[0]?.fields.outcome).toBe(outcome);
    expect(otel.spans()[0]?.status.code).toBe(ERROR_STATUS);
  });

  test('takes the valid traceparent of the Session as its parent', async () => {
    const otel = await tracedHarness();
    const session = await ours().connect();
    await session.callTool({
      name: 'echo_echo',
      arguments: { text: 'hi' },
      _meta: { traceparent: TRACEPARENT },
    });
    await until(() => otel.spans().length > 0);
    const [span] = otel.spans();
    expect(span).toMatchObject({
      traceId: TRACE_ID,
      parentSpanId: PARENT_ID,
    });
    expect(span?.spanId).not.toBe(PARENT_ID);
  });

  test.each([
    ['not a traceparent', 'nope'],
    ['a number', 12],
    ['a trace id of zeros', `00-${'0'.repeat(32)}-${PARENT_ID}-01`],
  ])('starts a new trace on %s', async (_name, traceparent) => {
    const otel = await tracedHarness();
    const session = await ours().connect();
    await session.callTool({
      name: 'echo_echo',
      arguments: { text: 'hi' },
      _meta: { traceparent },
    });
    await until(() => otel.spans().length > 0);
    const [span] = otel.spans();
    expect(span?.traceId).toMatch(/^(?!0{32})[0-9a-f]{32}$/);
    expect(span?.parentSpanId).toBeUndefined();
  });

  test('two calls in flight on one server keep their own trace', async () => {
    const otel = await tracedHarness();
    const session = await ours().connect();
    const other = 'f'.repeat(32);
    const aborts = [new AbortController(), new AbortController()];
    const calls = [TRACE_ID, other].map((traceId, index) =>
      session
        .callTool(
          {
            name: 'echo_hang',
            arguments: {},
            _meta: { traceparent: `00-${traceId}-${PARENT_ID}-01` },
          },
          { signal: aborts[index]?.signal },
        )
        .catch(() => {}),
    );
    const started = () =>
      ours().logs.filter((line) => line.event === 'tool.call.start');
    await until(() => started().length === 2);
    // The second one ends first.
    aborts[1]?.abort();
    await until(() => callLines().length === 1);
    aborts[0]?.abort();
    await Promise.all(calls);
    await until(() => otel.spans().length === 2);

    expect(callLines().map((line) => line.traceId)).toEqual([other, TRACE_ID]);
    for (const span of otel.spans()) {
      const lines = ours().logs.filter((line) => line.spanId === span.spanId);
      expect(lines.map((line) => [line.event, line.traceId])).toEqual([
        ['tool.call.start', span.traceId],
        ['tool.call', span.traceId],
      ]);
    }
    expect(new Set(otel.spans().map((span) => span.spanId)).size).toBe(2);
  });

  test('masks its name and attributes as a line is masked', async () => {
    const otel = await tracedHarness();
    await ours().gateway.fetch(
      new Request(`http://127.0.0.1:${PORT}/api/secrets/known`, {
        method: 'PUT',
        headers: {
          authorization: `Bearer ${TOKEN}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ value: 'sk-otel-witness-2' }),
      }),
    );
    const session = await ours().connect();
    await session
      .callTool({ name: 'echo_sk-otel-witness-2', arguments: {} })
      .catch(() => {});
    await until(() => otel.spans().length > 0);
    expect(otel.spans()[0]?.name).toBe('tools/call echo_«secret:known»');
    expect(otel.spans()[0]?.fields.tool).toBe('echo_«secret:known»');
    expect(otel.text()).not.toContain('sk-otel-witness-2');
  });

  test('does not follow logLevel', async () => {
    const otel = await tracedHarness({ logLevel: 'error' });
    await call('hi');
    await until(() => otel.spans().length > 0);
    expect(callLines()).toEqual([]);
  });

  test('does not exist while the export is off', async () => {
    harness = await startHarness({ echo }, undefined, {
      logPayloads: true,
      settings: { logLevel: 'debug' },
    });
    const session = await ours().connect();
    await session.callTool({
      name: 'echo_echo',
      arguments: { text: 'hi' },
      _meta: { traceparent: TRACEPARENT },
    });
    for (const line of ours().logs) {
      expect(line).not.toHaveProperty('traceId');
      expect(line).not.toHaveProperty('spanId');
    }
    expect(callLines()).toHaveLength(1);
  });
});

const api = async (method: string, path: string, body?: unknown) => {
  const response = await ours().gateway.fetch(
    new Request(`http://127.0.0.1:${PORT}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        'content-type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
  return response.text();
};

const putAuthorization = (value: string) =>
  api('PUT', `/api/secrets/${encodeURIComponent('otel/authorization')}`, {
    value,
  });

const suspended = () =>
  ours()
    .gateway.problems()
    .filter((p) => p.code === 'otel_secret_unusable');

describe('settings.otel.headers', () => {
  const FIRST = 'Bearer sk-otel-canary-first-0123';
  const SECOND = 'Bearer sk-otel-canary-second-456';
  const authorized = (endpoint: string) => ({
    otel: {
      endpoint,
      headers: { Authorization: '${secret:otel/authorization}' },
    },
  });

  test('waits for the Secret, then follows its value, which shows nowhere', async () => {
    const expected = { authorization: FIRST };
    const otel = await collector(expected);
    harness = await startHarness({ echo }, undefined, {
      logPayloads: true,
      settings: { ...authorized(otel.endpoint), logLevel: 'debug' },
    });

    // The Secret is absent: nothing leaves, and the rest goes on.
    await call('hi');
    await ours().platform.advance(10 * SEND_DELAY_MS);
    await sleep(50);
    expect([...otel.paths, ...otel.refused]).toEqual([]);
    expect(suspended()).toMatchObject([
      { severity: 'error', carrier: { kind: 'gateway' } },
    ]);
    expect(suspended()[0]?.message).toContain('otel/authorization');

    await putAuthorization(FIRST);
    expect(suspended()).toEqual([]);
    await until(() => events(otel).includes('tool.call'));
    expect(events(otel)).toContain('gateway.started');
    expect(new Set(otel.authorizations)).toEqual(new Set([FIRST]));

    expected.authorization = SECOND;
    await putAuthorization(SECOND);
    await call(`${FIRST} ${SECOND}`);
    await until(() => otel.authorizations.includes(SECOND));
    await until(() =>
      otel.records().some((r) => r.fields.args?.toString().includes('«secret')),
    );
    expect(otel.refused).toEqual([]);

    const seen = [
      otel.text(),
      ours().rawLines.join(''),
      await api('GET', '/api/secrets'),
      await api('GET', '/api/settings'),
      await api('GET', '/api/state'),
      await api('GET', '/health'),
    ].join('');
    expect(seen).not.toContain('sk-otel-canary');
    expect(JSON.parse(await api('GET', '/api/secrets'))).toMatchObject({
      secrets: [
        {
          name: 'otel/authorization',
          entries: [],
          otel_headers: ['Authorization'],
          state: 'ok',
        },
      ],
    });

    // Deleted: suspended again.
    await api(
      'DELETE',
      `/api/secrets/${encodeURIComponent('otel/authorization')}`,
    );
    expect(suspended()).toHaveLength(1);
  });

  test('the spans leave under the same headers, and wait for the same Secret', async () => {
    const expected = { authorization: FIRST };
    const otel = await collector(expected);
    harness = await startHarness({ echo }, undefined, {
      logPayloads: true,
      settings: { ...authorized(otel.endpoint), logLevel: 'debug' },
    });
    const settle = async () => {
      await ours().platform.advance(10 * SEND_DELAY_MS);
      await sleep(50);
    };
    const authorizedAs = () =>
      otel.headersTo('/v1/traces').map((headers) => headers.authorization);

    // Absent, then with a value no header can hold: neither signal leaves.
    await call('hi');
    await settle();
    await putAuthorization(`${FIRST}\n`);
    await call('hi');
    await settle();
    expect(suspended()).toHaveLength(1);
    expect([...otel.paths, ...otel.refused]).toEqual([]);

    await putAuthorization(FIRST);
    await until(() => otel.spans().length === 2);
    expect(new Set(authorizedAs())).toEqual(new Set([FIRST]));

    await settle();
    expected.authorization = SECOND;
    await putAuthorization(SECOND);
    const session = await ours().connect();
    await session
      .callTool({ name: `echo_${SECOND}`, arguments: { text: FIRST } })
      .catch(() => {});
    await until(() => otel.spans().length === 3);
    expect(authorizedAs().at(-1)).toBe(SECOND);
    expect(otel.refused).toEqual([]);
    expect(otel.spans().at(-1)?.name).toBe(
      'tools/call echo_«secret:otel/authorization»',
    );
    const seen = [
      otel.text(),
      ours().rawLines.join(''),
      await api('GET', '/api/secrets'),
      await api('GET', '/api/settings'),
      await api('GET', '/api/state'),
      await api('GET', '/health'),
    ].join('');
    expect(seen).not.toContain('sk-otel-canary');

    await settle();
    await api(
      'DELETE',
      `/api/secrets/${encodeURIComponent('otel/authorization')}`,
    );
    const sent = otel.paths.length;
    await call('hi');
    await settle();
    expect(otel.paths).toHaveLength(sent);
    expect(otel.refused).toEqual([]);
  });

  test('a Secret cited by a discarded otel is still used', async () => {
    harness = await startHarness({ echo }, undefined, {
      settings: {
        otel: {
          endpoint: 'not a URL',
          headers: { Authorization: '${secret:otel/authorization}' },
        },
      },
    });
    await putAuthorization(FIRST);
    expect(await api('GET', '/api/secrets')).toContain('"state":"ok"');
  });

  test('a plaintext value under a secret name raises a Problem and is masked', async () => {
    const otel = await collector({ authorization: FIRST });
    harness = await startHarness({ echo }, undefined, {
      logPayloads: true,
      settings: {
        otel: { endpoint: otel.endpoint, headers: { Authorization: FIRST } },
        logLevel: 'debug',
      },
    });
    await call(FIRST);
    await until(() => events(otel).includes('tool.call'));
    expect(otel.text()).not.toContain('sk-otel-canary');
    expect(ours().rawLines.join('')).not.toContain('sk-otel-canary');
    expect(
      ours()
        .gateway.problems()
        .filter((p) => p.code === 'secret_plaintext'),
    ).toMatchObject([{ carrier: { kind: 'config' } }]);
  });

  test('sends nothing from the OTEL_ variables of the environment', async () => {
    const foreign = {
      OTEL_EXPORTER_OTLP_HEADERS: 'authorization=Bearer foreign,x-foreign=1',
      OTEL_EXPORTER_OTLP_LOGS_HEADERS: 'x-foreign-logs=1',
      OTEL_EXPORTER_OTLP_TRACES_HEADERS: 'x-foreign-traces=1',
      OTEL_EXPORTER_OTLP_COMPRESSION: 'gzip',
      OTEL_EXPORTER_OTLP_LOGS_COMPRESSION: 'gzip',
      OTEL_EXPORTER_OTLP_TRACES_COMPRESSION: 'gzip',
    };
    Object.assign(process.env, foreign);
    try {
      const otel = await collector();
      harness = await startHarness({ echo }, undefined, {
        settings: {
          otel: { endpoint: otel.endpoint, headers: { 'X-Ours': 'team' } },
        },
      });
      await call('hi');
      await until(() => new Set(otel.paths).size === 2);
      for (const headers of otel.headers) {
        expect(headers).toMatchObject({ 'x-ours': 'team' });
        expect(Object.keys(headers)).not.toContainAnyValues([
          'authorization',
          'x-foreign',
          'x-foreign-logs',
          'x-foreign-traces',
          'content-encoding',
        ]);
      }
      // Read by the exporter only: the rest of the process keeps them.
      expect(process.env).toMatchObject(foreign);
    } finally {
      for (const name of Object.keys(foreign)) delete process.env[name];
    }
  });

  test('discards a reference inside a longer value, without quoting it', async () => {
    harness = await startHarness({ echo }, undefined, {
      settings: {
        otel: {
          endpoint: 'http://127.0.0.1:4318',
          headers: { Authorization: 'Bearer ${secret:otel/token}' },
        },
      },
    });
    const problem = ours()
      .gateway.problems()
      .find((p) => p.code === 'setting_discarded');
    expect(problem?.message).toStartWith(
      'settings.otel: headers.Authorization: a secret reference must be',
    );
  });
});

const outageProblems = () =>
  ours()
    .gateway.problems()
    .filter((p) => p.code === 'collector_unreachable');
const logged = (event: string) =>
  ours().logs.filter((line) => line.event === event);

/** Plays the delays of the export, real time passing for those of the SDK. */
async function eventually(done: () => boolean) {
  for (let i = 0; i < 100; i++) {
    if (done()) return;
    await ours().platform.advance(RETRY_DELAY_MS);
    await sleep(100);
  }
  throw new Error('what was expected did not happen');
}

describe('an unreachable collector', () => {
  test('raises its Problem while it is stopped, and two lines tell the outage', async () => {
    const first = await collector();
    harness = await startHarness({ echo }, undefined, {
      settings: settingsOf(first.endpoint),
    });
    await call('before');
    await until(() => events(first).includes('tool.call'));
    expect(outageProblems()).toEqual([]);

    await first.close();
    await call('during');
    await eventually(() => outageProblems().length > 0);
    expect(outageProblems()).toEqual([
      {
        code: 'collector_unreachable',
        severity: 'warning',
        carrier: { kind: 'gateway' },
        message: `the collector at ${first.endpoint} is unreachable: connection refused`,
      },
    ]);
    // The calls and the journal go on, and the outage is told once.
    await call('still');
    await ours().platform.advance(RETRY_DELAY_MS);
    await sleep(100);
    expect(logged('tool.call')).toHaveLength(3);
    expect(logged('otel.unreachable')).toMatchObject([
      {
        level: 'warn',
        endpoint: first.endpoint,
        cause: 'connection refused',
      },
    ]);

    const second = await collector(undefined, first.port);
    await eventually(() => outageProblems().length === 0);
    await until(() => events(second).includes('otel.reachable'));
    expect(logged('otel.unreachable')).toHaveLength(1);
    expect(logged('otel.reachable')).toMatchObject([
      { level: 'info', endpoint: first.endpoint, lost_lines: 0, lost_spans: 0 },
    ]);
    expect(events(second)).toContain('tool.call');
  }, 20_000);

  test('is not raised by a send the SDK catches up by retrying', async () => {
    const otel = await collector();
    otel.statuses.push(503);
    harness = await startHarness({ echo }, undefined, {
      settings: settingsOf(otel.endpoint),
    });
    await eventually(() => events(otel).includes('gateway.started'));
    expect(logged('otel.unreachable')).toEqual([]);
    expect(outageProblems()).toEqual([]);
  });

  test.each([
    ['refuses', 400, 1],
    ['keeps asking to retry', 503, 20],
  ])(
    'names the status of a collector that %s',
    async (_name, status, times) => {
      const otel = await collector();
      otel.statuses.push(...Array<number>(times).fill(status));
      harness = await startHarness({ echo }, undefined, {
        settings: settingsOf(otel.endpoint),
      });
      await eventually(() => outageProblems().length > 0);
      expect(outageProblems()[0]?.message).toEndWith(
        `is unreachable: HTTP ${status}`,
      );
      expect(logged('otel.unreachable')).toHaveLength(1);
    },
    20_000,
  );

  test('drops its Problem with settings.otel', async () => {
    const otel = await collector();
    await otel.close();
    harness = await startHarness({ echo }, undefined, {
      settings: settingsOf(otel.endpoint),
    });
    await eventually(() => outageProblems().length > 0);
    await editConfig(ours(), { mcpServers: { echo } });
    expect(outageProblems()).toEqual([]);
  }, 20_000);

  test('is one Problem and two lines for the logs and the traces together', async () => {
    const otel = await collector();
    otel.failing.set('/v1/logs', 400).set('/v1/traces', 404);
    harness = await startHarness({ echo }, undefined, {
      settings: settingsOf(otel.endpoint),
    });
    await call('hi');
    await eventually(() => new Set(otel.failed).size === 2);
    await eventually(() => outageProblems().length > 0);
    expect(outageProblems()).toHaveLength(1);

    // The logs pass again, the traces do not: still the same outage.
    otel.failing.delete('/v1/logs');
    await call('hi');
    await until(() => events(otel).includes('tool.call'));
    await ours().platform.advance(RETRY_DELAY_MS);
    await sleep(100);
    expect(outageProblems()).toMatchObject([
      {
        message: `the collector at ${otel.endpoint} is unreachable: HTTP 404`,
      },
    ]);
    expect(logged('otel.reachable')).toEqual([]);

    otel.failing.delete('/v1/traces');
    await call('last');
    await eventually(() => outageProblems().length === 0);
    await until(() => events(otel).includes('otel.reachable'));
    expect(logged('otel.unreachable')).toHaveLength(1);
    const back = logged('otel.reachable');
    expect(back).toMatchObject([{ level: 'info', endpoint: otel.endpoint }]);

    // What never arrived is what the line says was lost.
    const calls = logged('tool.call').length;
    expect(back[0]?.lost_spans).toBe(calls - otel.spans().length);
    expect(events(otel)).not.toContain('gateway.started');
    expect(back[0]?.lost_lines).toBe(
      ours().logs.length - otel.records().length,
    );
  }, 20_000);

  test('is raised by the traces alone', async () => {
    const otel = await collector();
    otel.failing.set('/v1/traces', 404);
    harness = await startHarness({ echo }, undefined, {
      settings: settingsOf(otel.endpoint),
    });
    await call('hi');
    await until(() => events(otel).includes('tool.call'));
    await eventually(() => outageProblems().length > 0);
    expect(logged('otel.unreachable')).toMatchObject([{ cause: 'HTTP 404' }]);
    await editConfig(ours(), { mcpServers: { echo } });
    expect(outageProblems()).toEqual([]);
    expect(logged('otel.reachable')).toEqual([]);
  }, 20_000);
});

const relay = { command: 'relay-server', args: [] };

describe('the trace past the Gateway', () => {
  async function relayHarness(
    era: 'legacy' | 'modern',
    settings?: Record<string, unknown>,
  ): Promise<RelayServerSpy> {
    const spy = createRelaySpy();
    harness = await startHarness(
      { relay },
      { 'relay-server': relayProgram(() => spy, era) },
      { settings },
    );
    return spy;
  }

  const steps = async (meta: Record<string, unknown>) => {
    const session = await ours().connect();
    return session.callTool({
      name: 'relay_steps',
      arguments: {},
      _meta: meta,
    });
  };

  describe.each(['legacy', 'modern'] as const)('to a %s server', (era) => {
    test('names the span of the call as the parent, tracestate as it came', async () => {
      const otel = await collector();
      const spy = await relayHarness(era, settingsOf(otel.endpoint));
      const result = await steps({
        traceparent: TRACEPARENT,
        tracestate: 'vendor=1,other=2',
      });
      await until(() => otel.spans().length > 0);
      const [span] = otel.spans();
      expect(spy.traces).toEqual([
        {
          traceparent: `00-${TRACE_ID}-${span?.spanId}-01`,
          tracestate: 'vendor=1,other=2',
        },
      ]);
      // The server ignores the trace context, and answers as before.
      expect(result.content).toEqual([{ type: 'text', text: 'done' }]);
    });

    test('adds nothing while the export is off', async () => {
      const spy = await relayHarness(era);
      await steps({ traceparent: TRACEPARENT, tracestate: 'vendor=1' });
      expect(spy.metaKeys).toHaveLength(1);
      expect(spy.metaKeys[0]).not.toContain('traceparent');
      expect(spy.metaKeys[0]).not.toContain('tracestate');
    });
  });

  test.each([
    ['no traceparent', { tracestate: 'vendor=1' }],
    ['a traceparent that is none', { traceparent: 'x', tracestate: 'v=1' }],
    [
      'a tracestate that is no string',
      { traceparent: TRACEPARENT, tracestate: 12 },
    ],
  ])('passes no tracestate on %s', async (_name, meta) => {
    const otel = await collector();
    const spy = await relayHarness('modern', settingsOf(otel.endpoint));
    await steps(meta);
    await until(() => otel.spans().length > 0);
    const [span] = otel.spans();
    expect(spy.traces).toEqual([
      {
        traceparent: `00-${span?.traceId}-${span?.spanId}-01`,
        tracestate: undefined,
      },
    ]);
  });

  test('reaches the API of the fs Module, and the lines of the Module', async () => {
    const received: unknown[] = [];
    let status = 200;
    const api = createServer((request, response) => {
      received.push(request.headers.traceparent);
      response
        .writeHead(status, { 'content-type': 'application/json' })
        .end(JSON.stringify({ files: [], total: 0, page: 1 }));
    });
    await new Promise<void>((done) => api.listen(0, '127.0.0.1', done));
    const address = api.address();
    if (address === null || typeof address === 'string')
      throw new Error('port');
    const fsProgram: FakeProgram = ({ stdin, stdout }) =>
      findModule('fs')
        ?.create({
          FS_BASE_URL: `http://127.0.0.1:${address.port}`,
          FS_API_KEY: 'k',
        })
        .connect(new StdioServerTransport(stdin, stdout));
    try {
      const otel = await collector();
      harness = await startHarness(
        { fs: { command: 'fs-module', args: [] } },
        { 'fs-module': fsProgram },
        { settings: settingsOf(otel.endpoint) },
      );
      const session = await ours().connect();
      const list = () =>
        session.callTool({
          name: 'fs_list_directory',
          arguments: { path: '/' },
        });
      await list();
      await until(() => otel.spans().length === 1);
      const [span] = otel.spans();
      expect(received).toEqual([`00-${span?.traceId}-${span?.spanId}-01`]);

      status = 503;
      await list();
      await until(() => otel.spans().length === 2);
      const failed = otel.spans()[1];
      expect(
        ours().logs.find((line) => line.event === 'server.message'),
      ).toMatchObject({ server: 'fs', trace_id: failed?.traceId });

      await editConfig(ours(), {
        mcpServers: { fs: { command: 'fs-module', args: [] } },
      });
      await list();
      expect(received[2]).toBeUndefined();
    } finally {
      api.closeAllConnections();
      api.close();
    }
  });
});
