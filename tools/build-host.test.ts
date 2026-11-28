import { describe, expect, test } from 'bun:test';
import { hostTarget } from './build-host.ts';

const targets = ['linux-x64', 'darwin-arm64'] as const;

describe('hostTarget', () => {
  test('picks the target of the machine that builds', () => {
    expect(hostTarget('linux', 'x64', targets)).toBe('linux-x64');
    expect(hostTarget('darwin', 'arm64', targets)).toBe('darwin-arm64');
  });

  test('refuses an architecture without a target instead of falling back', () => {
    expect(() => hostTarget('linux', 'arm64', targets)).toThrow('linux-arm64');
    expect(() => hostTarget('darwin', 'x64', targets)).toThrow('darwin-x64');
  });
});
