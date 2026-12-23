import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { hostname } from 'node:os';
import {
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
import type { ExportSender } from './export-queue.ts';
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

const resource = () =>
  resourceFromAttributes({
    'service.name': 'umcp',
    'service.version': GATEWAY_VERSION,
    'host.name': hostname(),
  });

interface SdkExporter<Batch> {
  export(
    batch: Batch,
    done: (result: { code: number; error?: Error }) => void,
  ): void;
}

/** The connection to `<endpoint><path>`, and the one way to send through it. */
function connect({ endpoint }: OtelSettings, path: string) {
  const url = signalUrl(endpoint, path);
  const agent = new (url.startsWith('https:') ? HttpsAgent : HttpAgent)({
    keepAlive: true,
    proxyEnv: process.env,
  });
  return {
    options: {
      url,
      timeoutMillis: SEND_TIMEOUT_MS,
      httpAgentOptions: () => agent,
    },
    post<Batch>(exporter: SdkExporter<Batch>, batch: Batch): Promise<void> {
      return new Promise((resolve, reject) => {
        // The timeout of the SDK only counts silence: a response that never
        // ends would hold the queue, then the stop. Real time, not `Platform`,
        // because the SDK counts its own timeout and retries that way.
        const deadline = setTimeout(() => agent.destroy(), SEND_TIMEOUT_MS);
        exporter.export(batch, ({ code, error }) => {
          clearTimeout(deadline);
          // 0 is ExportResultCode.SUCCESS, of @opentelemetry/core.
          if (code === 0) resolve();
          else reject(error ?? new Error('the export failed'));
        });
      });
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
export function createLogSender(target: OtelSettings): ExportSender<LogLine> {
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
  const connection = connect(target, '/v1/logs');
  const exporter = new OTLPLogExporter(connection.options);

  return {
    send(lines) {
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
      return connection.post(exporter, batch);
    },
    close: () => exporter.shutdown(),
  };
}

/** The spans are made once their call has ended, under the ids it was given. */
export function createSpanSender(
  target: OtelSettings,
): ExportSender<EndedSpan> {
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
  const connection = connect(target, '/v1/traces');
  const exporter = new OTLPTraceExporter(connection.options);

  return {
    send(spans) {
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
      return connection.post(exporter, batch);
    },
    close: () => exporter.shutdown(),
  };
}
