import { afterEach, describe, expect, test } from 'bun:test';
import { createServer } from 'node:http';
import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { SEND_DELAY_MS } from '../../src/otel/log-export.ts';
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
  const payloads = () =>
    bodies.flatMap(
      (body) => Payload.parse(JSON.parse(body) as unknown).resourceLogs,
    );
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

    expect(otel.paths[0]).toBe('/v1/logs');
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
