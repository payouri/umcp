import { describe, expect, test } from 'bun:test';
import { LOG_TEXT_MAX_BYTES, truncateBytes } from './truncate.ts';

describe('truncateBytes', () => {
  test('keeps a text that fits', () => {
    expect(truncateBytes('short')).toBe('short');
  });

  test('cuts to 4 Kio, mark included', () => {
    const cut = truncateBytes('x'.repeat(10_000));
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(LOG_TEXT_MAX_BYTES);
    expect(cut.endsWith('…[truncated]')).toBe(true);
  });

  test('never cuts inside a character', () => {
    const cut = truncateBytes('é'.repeat(5000));
    expect(cut).not.toContain('�');
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(LOG_TEXT_MAX_BYTES);
  });
});
