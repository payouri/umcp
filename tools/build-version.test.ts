import { describe, expect, test } from 'bun:test';
import { buildVersion } from './build-version.ts';

describe('buildVersion', () => {
  test('takes the X.Y.Z of a release', () => {
    expect(buildVersion('1.7.0')).toBe('1.7.0');
  });

  test('leaves a build that asks for no version without one', () => {
    expect(buildVersion(undefined)).toBeUndefined();
  });

  test.each(['', 'v1.7.0', '1.7', '1.7.0-rc.1', '1.7.0\n', ' 1.7.0'])(
    'refuses %j',
    (raw) => {
      expect(() => buildVersion(raw)).toThrow('UMCP_BUILD_VERSION');
    },
  );
});
