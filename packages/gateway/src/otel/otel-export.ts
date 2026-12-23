import {
  type OtelSettings,
  TraceparentSchema,
  TracestateSchema,
} from '@umcp/contracts';
import type { Platform } from '@umcp/platform';
import type { LogFields, LogLine } from '../log/logger.ts';
import type { SecretLookup } from '../secrets/env.ts';
import {
  createOutageTracker,
  type Outage,
  type OutageListeners,
} from './collector-outage.ts';
import { createExportQueue } from './export-queue.ts';
import type { SdkMessageListener } from './sdk.ts';

/** A span that ended, as it waits for the collector. */
export interface EndedSpan {
  traceId: string;
  spanId: string;
  /** The span of the Session that this one continues. */
  parentSpanId?: string;
  name: string;
  /** Epoch milliseconds. */
  startTime: number;
  endTime: number;
  attributes: LogFields;
  failed: boolean;
}

/** The trace context a request carries in `_meta` (SEP-414). */
export interface TraceContext {
  traceparent: string;
  tracestate?: string;
}

/**
 * The span of one tool call while it runs. Its ids are the trace context of
 * that call, and of no other.
 */
export interface CallSpan {
  readonly traceId: string;
  readonly spanId: string;
  /** What the call hands on: its parent is this span. */
  readonly context: TraceContext;
  /** `attributes` are the fields of the `tool.call` line. */
  end(attributes: LogFields & { durationMs: number; outcome: string }): void;
}

export interface OtelExport {
  /** Takes a line of the logger. Never waits, never throws. */
  line: (line: LogLine) => void;
  /**
   * `undefined` while the export is off. `session` is what the `_meta` of the
   * Session holds, whatever its shape: without a valid `traceparent`, a new
   * trace begins.
   */
  startCall: (
    name: string,
    session: Readonly<Record<string, unknown>> | undefined,
  ) => CallSpan | undefined;
  /** See `ExportQueue.configure`. */
  configure(target: OtelSettings | undefined): void;
  /** Set while the collector does not take the lines or the spans. */
  outage: () => Outage | undefined;
  close(): Promise<void>;
}

export interface OtelExportOptions extends OutageListeners {
  platform: Pick<Platform, 'setTimer'>;
  /** The mask of the logger: the spans leave under the same one. */
  mask: <T>(value: T) => T;
  onLoadFailure: (error: unknown) => void;
  /** The Vault, for the headers of both queues (`ExportQueueOptions.secrets`). */
  secrets: SecretLookup;
  /** What the SDK has to say, which it would otherwise keep or print. */
  onSdkMessage: SdkMessageListener;
}

const FAILED_OUTCOMES: ReadonlySet<string> = new Set([
  'tool_error',
  'protocol_error',
  'gateway_error',
]);

// The one way to the SDK: with no `settings.otel`, none of it is evaluated.
const loadSdk = () => import('./sdk.ts');

const randomId = (bytes: number) =>
  crypto.getRandomValues(Buffer.alloc(bytes)).toString('hex');

export function createOtelExport(options: OtelExportOptions): OtelExport {
  const { platform, mask, onLoadFailure, secrets, onSdkMessage } = options;
  const outages = createOutageTracker(options);
  const lines = createExportQueue<LogLine>({
    platform,
    onLoadFailure,
    open: async (target) =>
      (await loadSdk()).createLogSender(target, onSdkMessage),
    secrets,
    report: outages.of('lines'),
  });
  const spans = createExportQueue<EndedSpan>({
    platform,
    onLoadFailure,
    open: async (target) =>
      (await loadSdk()).createSpanSender(target, onSdkMessage),
    secrets,
    report: outages.of('spans'),
  });
  let on = false;

  return {
    line: lines.push,

    startCall(name, session) {
      if (!on) return undefined;
      const parent = TraceparentSchema.safeParse(session?.traceparent).data;
      // W3C: a `tracestate` belongs to the `traceparent` it came with.
      const tracestate =
        parent && TracestateSchema.safeParse(session?.tracestate).data;
      const ids = {
        traceId: parent?.traceId ?? randomId(16),
        spanId: randomId(8),
      };
      const startTime = Date.now();
      return {
        ...ids,
        context: {
          // Always sampled: the span of this call is always recorded.
          traceparent: `00-${ids.traceId}-${ids.spanId}-01`,
          ...(tracestate !== undefined && { tracestate }),
        },
        end(attributes) {
          spans.push({
            ...ids,
            ...(parent !== undefined && { parentSpanId: parent.parentSpanId }),
            name: mask(name),
            startTime,
            endTime: startTime + attributes.durationMs,
            attributes: mask(attributes),
            failed: FAILED_OUTCOMES.has(attributes.outcome),
          });
        },
      };
    },

    configure(target) {
      on = target !== undefined;
      lines.configure(target);
      spans.configure(target);
    },

    outage: outages.current,

    async close() {
      await Promise.all([lines.close(), spans.close()]);
    },
  };
}
