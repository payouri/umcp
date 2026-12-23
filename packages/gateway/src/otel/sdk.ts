import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { hostname } from 'node:os';
import { SeverityNumber } from '@opentelemetry/api';
import { OTLPLogExporter } from '@opentelemetry/exporter-logs-otlp-http';
import { resourceFromAttributes } from '@opentelemetry/resources';
import {
  LoggerProvider,
  type ReadableLogRecord,
} from '@opentelemetry/sdk-logs';
import type { LogLevel, OtelSettings } from '@umcp/contracts';
import { GATEWAY_VERSION } from '../version.ts';
import type { LogSender } from './log-export.ts';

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

/**
 * The SDK makes the records and posts them. Its `BatchLogRecordProcessor` is
 * not used: when its queue is full it drops the new records, and the Gateway
 * loses the oldest (`log-export.ts`).
 */
export function createSdkSender({ endpoint }: OtelSettings): LogSender {
  let records: ReadableLogRecord[] = [];
  const provider = new LoggerProvider({
    resource: resourceFromAttributes({
      'service.name': 'umcp',
      'service.version': GATEWAY_VERSION,
      'host.name': hostname(),
    }),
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
  const url = signalUrl(endpoint, '/v1/logs');
  const agent = new (url.startsWith('https:') ? HttpsAgent : HttpAgent)({
    keepAlive: true,
    proxyEnv: process.env,
  });
  const exporter = new OTLPLogExporter({
    url,
    timeoutMillis: SEND_TIMEOUT_MS,
    httpAgentOptions: () => agent,
  });

  return {
    send(lines) {
      for (const { ts, level, ...attributes } of lines) {
        logger.emit({
          timestamp: new Date(ts),
          severityNumber: SEVERITY[level],
          severityText: level,
          body: attributes.event,
          attributes,
        });
      }
      const batch = records;
      records = [];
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
    close: () => exporter.shutdown(),
  };
}
