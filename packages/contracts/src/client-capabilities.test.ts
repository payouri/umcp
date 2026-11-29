import { describe, expect, test } from 'bun:test';
import { ElicitationCapabilitySchema } from './client-capabilities.ts';

describe('ElicitationCapabilitySchema', () => {
  test('accepts the empty capability and the two modes', () => {
    expect(ElicitationCapabilitySchema.safeParse({}).success).toBe(true);
    expect(
      ElicitationCapabilitySchema.safeParse({ form: {}, url: {} }).success,
    ).toBe(true);
  });

  test('refuses an array, a non-object mode and a non-object', () => {
    for (const value of [[1, 2], { form: 'yes' }, { url: 42 }, null, 'x']) {
      expect(ElicitationCapabilitySchema.safeParse(value).success).toBe(false);
    }
  });

  test('drops the keys it does not know', () => {
    expect(ElicitationCapabilitySchema.parse({ form: {}, junk: 'x' })).toEqual({
      form: {},
    });
  });
});
