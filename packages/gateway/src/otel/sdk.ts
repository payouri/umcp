import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { Agent as HttpAgent, IncomingMessage } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { hostname } from 'node:os';
import {
  DiagLogLevel,
  diag,
  ROOT_CONTEXT,
  SeverityNumber,
  SpanKind,
  SpanStatusCode,
  TraceFlags,
  trace,
} from '@opentelemetry/api';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  LoggerProvider,
  type ReadableLogRecord,
} from '@opentelemetry/sdk-logs';
import {
  AlwaysOnSampler,
  type ReadableSpan,
  TracerProvider,
} from '@opentelemetry/sdk-trace';
import type { LogLevel, OtelSettings } from '@umcp/contracts';
import type { LogLine } from '../log/logger.ts';
import { GATEWAY_VERSION } from '../version.ts';
import { type ExportSender, SendError } from './export-queue.ts';
import type { EndedSpan } from './otel-export.ts';

/** The whole of one send, the retries of the SDK included. */
const SEND_TIMEOUT_MS = 3000;

const SEVERITY: Record<LogLevel, SeverityNumber> = {
  error: SeverityNumber.ERROR,
  warn: SeverityNumber.WARN,
  info: SeverityNumber.INFO,
  debug: SeverityNumber.DEBUG,
};

function signalUrl(endpoint: string, path: string): string {
  const url = new URL(endpoint);
  url.pathname = `${url.pathname.replace(/\/+$/, '')}${path}`;
  return url.href;
}

export type SdkMessageListener = (
  severity: 'error' | 'other',
  message: string,
) => void;

/** Why a send failed, in the words of the Problem and of the log. */
function sendError(
  error: unknown,
  expired: boolean,
  status: number | undefined,
): SendError {
  const code =
    error instanceof Error && 'code' in error ? error.code : undefined;
  // The exporter puts the HTTP status there when it will not retry.
  if (typeof code === 'number') {
    return new SendError(`HTTP ${code}`, { refused: true });
  }
  const message = error instanceof Error ? error.message : String(error);
  if (expired || message === 'Request timed out') {
    return new SendError('timeout');
  }
  if (code === 'ECONNREFUSED') return new SendError('connection refused');
  // Past its retries of a 429 or a 503, the exporter no longer has the status.
  if (status !== undefined && status >= 300) {
    return new SendError(`HTTP ${status}`);
  }
  return new SendError(typeof code === 'string' ? code : message);
}

/** The SDK says nothing until it is given a logger, and only one for the process. */
function listenToSdk(onMessage: SdkMessageListener) {
  const as =
    (severity: 'error' | 'other') =>
    (...parts: unknown[]) =>
      onMessage(severity, parts.map(String).join(' '));
  diag.setLogger(
    {
      error: as('error'),
      warn: as('other'),
      info: as('other'),
      debug: as('other'),
      verbose: as('other'),
    },
    // Below it, the SDK dumps every record it sends.
    { logLevel: DiagLogLevel.INFO, suppressOverrideMessage: true },
  );
}

const resource = () =>
  resourceFromAttributes({
    'service.name': 'umcp',
    'service.version': GATEWAY_VERSION,
    'host.name': hostname(),
  });

/**
 * The exporter adds the headers and the compression of `OTEL_EXPORTER_OTLP_*` to
 * its own. Those variables belong to another program, whose key would then reach
 * this collector: only the Config decides (spec section 15.5). The exporter reads
 * them in its constructor, and nothing else runs meanwhile.
 */
function withoutExporterEnv<T>(construct: () => T): T {
  const hidden = Object.entries(process.env).filter(([name]) =>
    name.startsWith('OTEL_EXPORTER_OTLP_'),
  );
  for (const [name] of hidden) delete process.env[name];
  try {
    return construct();
  } finally {
    Object.assign(process.env, Object.fromEntries(hidden));
  }
}

interface SdkExporter<Batch> {
  export(
    batch: Batch,
    done: (result: { code: number; error?: Error }) => void,
  ): void;
  shutdown(): Promise<void>;
}

type Headers = Readonly<Record<string, string>>;
type ExporterOptions = NonNullable<
  ConstructorParameters<typeof OTLPTraceExporter>[0]
>;

/**
 * The connection to `<endpoint><path>`, and the one way to send through it: an
 * exporter made elsewhere would miss the headers and read the environment.
 */
function connect<Batch>(
  { endpoint }: OtelSettings,
  path: string,
  construct: (options: ExporterOptions) => SdkExporter<Batch>,
) {
  const url = signalUrl(endpoint, path);
  const agent = new (url.startsWith('https:') ? HttpsAgent : HttpAgent)({
    keepAlive: true,
    proxyEnv: process.env,
  });
  // The SDK asks for them at each request: they follow the Vault. One send at a
  // time, so the batch and its headers cannot cross.
  let sent: Headers = {};
  const exporter = withoutExporterEnv(() =>
    construct({
      url,
      headers: async () => ({ ...sent }),
      timeoutMillis: SEND_TIMEOUT_MS,
      httpAgentOptions: () => agent,
    }),
  );

  // The status of the last answer on this connection, which the exporter may drop.
  let status: number | undefined;
  const onResponse = (message: unknown) => {
    if (typeof message !== 'object' || message === null) return;
    if (!('request' in message) || !('response' in message)) return;
    const { request, response } = message;
    if (typeof request !== 'object' || request === null) return;
    if (!('agent' in request) || request.agent !== agent) return;
    if (response instanceof IncomingMessage) status = response.statusCode;
  };
  subscribe('http.client.response.finish', onResponse);

  return {
    post(batch: Batch, headers: Headers): Promise<void> {
      sent = headers;
      return new Promise((resolve, reject) => {
        // The timeout of the SDK only counts silence: a response that never
        // ends would hold the queue, then the stop. Real time, not `Platform`,
        // because the SDK counts its own timeout and retries that way.
        let expired = false;
        const deadline = setTimeout(() => {
          expired = true;
          agent.destroy();
        }, SEND_TIMEOUT_MS);
        status = undefined;
        exporter.export(batch, ({ code, error }) => {
          clearTimeout(deadline);
          // 0 is ExportResultCode.SUCCESS, of @opentelemetry/core. An answer
          // cut at the deadline passes for one, after a 2xx.
          if (code === 0 && !expired) resolve();
          else reject(sendError(error, expired, status));
        });
      });
    },
    close: () => {
      unsubscribe('http.client.response.finish', onResponse);
      return exporter.shutdown();
    },
  };
}

/** The context of a span that was made elsewhere, under its ids. */
const contextOf = (traceId: string, spanId: string, isRemote = false) =>
  trace.setSpanContext(ROOT_CONTEXT, {
    traceId,
    spanId,
    traceFlags: TraceFlags.SAMPLED,
    isRemote,
  });

/**
 * The SDK makes the records and posts them. Its `BatchLogRecordProcessor` is
 * not used: when its queue is full it drops the new records, and the Gateway
 * loses the oldest (`export-queue.ts`).
 */
export function createLogSender(
  target: OtelSettings,
  onSdkMessage: SdkMessageListener,
): ExportSender<LogLine> {
  listenToSdk(onSdkMessage);
  let records: ReadableLogRecord[] = [];
  const provider = new LoggerProvider({
    resource: resource(),
    // A line keeps all its fields, whatever their number.
    logRecordLimits: { attributeCountLimit: Number.POSITIVE_INFINITY },
    processors: [
      {
        onEmit: (record) => void records.push(record),
        forceFlush: async () => {},
        shutdown: async () => {},
      },
    ],
  });
  const logger = provider.getLogger('umcp', GATEWAY_VERSION);
  const connection = connect<ReadableLogRecord[]>(
    target,
    '/v1/logs',
    (options) => new OTLPLogExporter(options),
  );

  return {
    send(lines, headers) {
      for (const { ts, level, ...attributes } of lines) {
        const { traceId, spanId } = attributes;
        logger.emit({
          timestamp: new Date(ts),
          severityNumber: SEVERITY[level],
          severityText: level,
          body: attributes.event,
          attributes,
          // A line of a server can hold any text here: the SDK leaves out ids
          // that are not valid.
          ...(typeof traceId === 'string' &&
            typeof spanId === 'string' && {
              context: contextOf(traceId, spanId),
            }),
        });
      }
      const batch = records;
      records = [];
      return connection.post(batch, headers);
    },
    close: connection.close,
  };
}

/** The spans are made once their call has ended, under the ids it was given. */
export function createSpanSender(
  target: OtelSettings,
  onSdkMessage: SdkMessageListener,
): ExportSender<EndedSpan> {
  listenToSdk(onSdkMessage);
  let ended: ReadableSpan[] = [];
  let making: EndedSpan | undefined;
  const provider = new TracerProvider({
    resource: resource(),
    // Every call has its span: its log lines name it, whatever the Session
    // said of sampling.
    sampler: new AlwaysOnSampler(),
    idGenerator: {
      generateTraceId: () => making?.traceId ?? '',
      generateSpanId: () => making?.spanId ?? '',
    },
    spanProcessors: [
      {
        onStart: () => {},
        onEnd: (span) => void ended.push(span),
        forceFlush: async () => {},
        shutdown: async () => {},
      },
    ],
  });
  const tracer = provider.getTracer('umcp', GATEWAY_VERSION);
  const connection = connect<ReadableSpan[]>(
    target,
    '/v1/traces',
    (options) => new OTLPTraceExporter(options),
  );

  return {
    send(spans, headers) {
      for (const span of spans) {
        making = span;
        const made = tracer.startSpan(
          span.name,
          {
            kind: SpanKind.SERVER,
            startTime: new Date(span.startTime),
            attributes: span.attributes,
          },
          span.parentSpanId === undefined
            ? ROOT_CONTEXT
            : contextOf(span.traceId, span.parentSpanId, true),
        );
        if (span.failed) made.setStatus({ code: SpanStatusCode.ERROR });
        made.end(new Date(span.endTime));
      }
      const batch = ended;
      ended = [];
      return connection.post(batch, headers);
    },
    close: connection.close,
  };
}
