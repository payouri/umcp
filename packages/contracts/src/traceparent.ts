import { z } from 'zod';

// The W3C Trace Context header: an id of zeros is invalid, `ff` is no version.
const TRACEPARENT =
  /^(?!ff)([0-9a-f]{2})-(?!0{32})([0-9a-f]{32})-(?!0{16})([0-9a-f]{16})-[0-9a-f]{2}(-.*)?$/;

/** The `_meta.traceparent` of a request (SEP-414): the trace it takes part in. */
export const TraceparentSchema = z
  .string()
  .regex(TRACEPARENT)
  // Only a version after `00` may carry more fields.
  .refine((text) => !text.startsWith('00-') || text.length === 55)
  .transform((text) => {
    const [, , traceId = '', parentSpanId = ''] = TRACEPARENT.exec(text) ?? [];
    return { traceId, parentSpanId };
  });
