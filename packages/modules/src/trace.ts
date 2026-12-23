import { AsyncLocalStorage } from 'node:async_hooks';
import { z } from 'zod';

const TraceMetaSchema = z.object({
  traceparent: z
    .string()
    .regex(/^[0-9a-f]{2}-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/),
  // The Session wrote it, and `fetch` throws on a header value it refuses.
  tracestate: z
    .string()
    .regex(/^[\t -~]+$/)
    .optional()
    .catch(undefined),
});

// No `tracestate` key without a value: `fetch` would send "undefined".
const CallTraceSchema = TraceMetaSchema.transform(
  ({ traceparent, tracestate }) => ({
    traceparent,
    ...(tracestate !== undefined && { tracestate }),
  }),
);

/** The trace context of one tool call, as its `_meta` carried it (SEP-414). */
export type CallTrace = z.infer<typeof CallTraceSchema>;

const running = new AsyncLocalStorage<CallTrace | undefined>();

/** Runs one tool call under the trace context of its `_meta`, if it has one. */
export function withCallTrace<T>(meta: unknown, run: () => T): T {
  return running.run(CallTraceSchema.safeParse(meta).data, run);
}

/** The trace context of the call being run, when its request carried one. */
export function callTrace(): CallTrace | undefined {
  return running.getStore();
}

export function traceIdOf({ traceparent }: CallTrace): string {
  return traceparent.slice(3, 35);
}
