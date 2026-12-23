import { afterEach, describe, expect, test } from 'bun:test';
import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { SEND_DELAY_MS } from '../../src/otel/export-queue.ts';
import { GATEWAY_VERSION } from '../../src/version.ts';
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

/** A fake collector: the OTLP/HTTP requests it took, decoded. */
async function startCollector() {
  const paths: string[] = [];
  const bodies: string[] = [];
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => {
      body += chunk.toString();
    });
    request.on('end', () => {
      paths.push(request.url ?? '');
      bodies.push(body);
      response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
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
    paths,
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

async function collector() {
  const made = await startCollector();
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
