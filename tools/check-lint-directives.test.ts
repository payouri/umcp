import { describe, expect, test } from 'bun:test';
import { findBareDirectives } from './check-lint-directives';

describe('findBareDirectives', () => {
  test('rejects a next-line directive without reason', () => {
    expect(
      findBareDirectives(
        '// oxlint-disable-next-line typescript/no-unsafe-assignment\nconst v = 1;',
      ),
    ).toEqual([1]);
  });

  test('rejects a block directive without reason', () => {
    expect(findBareDirectives('x;\n/* oxlint-disable */')).toEqual([2]);
  });

  test('rejects an eslint directive without reason', () => {
    expect(findBareDirectives('// eslint-disable-line no-console')).toEqual([
      1,
    ]);
  });

  test('accepts a directive with a reason', () => {
    expect(
      findBareDirectives(
        '// oxlint-disable-next-line typescript/no-unsafe-assignment -- JSON.parse validé par zod juste après',
      ),
    ).toEqual([]);
  });
});
