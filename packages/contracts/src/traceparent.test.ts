import { describe, expect, test } from 'bun:test';
import { TraceparentSchema } from './traceparent.ts';

const TRACE_ID = '0af7651916cd43dd8448eb211c80319c';
const SPAN_ID = 'b7ad6b7169203331';
const ids = { traceId: TRACE_ID, parentSpanId: SPAN_ID };

describe('TraceparentSchema', () => {
  test.each([
    `00-${TRACE_ID}-${SPAN_ID}-01`,
    `00-${TRACE_ID}-${SPAN_ID}-00`,
    `01-${TRACE_ID}-${SPAN_ID}-01-more`,
  ])('reads %s', (text) => {
    expect(TraceparentSchema.parse(text)).toEqual(ids);
  });

  test.each([
    undefined,
    '',
    'nope',
    `ff-${TRACE_ID}-${SPAN_ID}-01`,
    `00-${'0'.repeat(32)}-${SPAN_ID}-01`,
    `00-${TRACE_ID}-${'0'.repeat(16)}-01`,
    `00-${TRACE_ID.toUpperCase()}-${SPAN_ID}-01`,
    `00-${TRACE_ID}-${SPAN_ID}`,
    `00-${TRACE_ID}-${SPAN_ID}-01-more`,
  ])('refuses %s', (text) => {
    expect(TraceparentSchema.safeParse(text).success).toBe(false);
  });
});
