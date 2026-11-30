import { describe, expect, test } from 'bun:test';
import { hostTarget, selectTargets } from './build-host.ts';

const targets = ['linux-x64', 'linux-arm64', 'darwin-arm64'] as const;

describe('hostTarget', () => {
  test('picks the target of the machine that builds', () => {
    expect(hostTarget('linux', 'x64', targets)).toBe('linux-x64');
    expect(hostTarget('darwin', 'arm64', targets)).toBe('darwin-arm64');
  });

  test('refuses an architecture without a target instead of falling back', () => {
    expect(hostTarget('linux', 'arm64', targets)).toBe('linux-arm64');
    expect(() => hostTarget('linux', 'riscv64', targets)).toThrow(
      'linux-riscv64',
    );
    expect(() => hostTarget('darwin', 'x64', targets)).toThrow('darwin-x64');
  });
});

describe('selectTargets', () => {
  const defaults = ['linux-x64', 'darwin-arm64'] as const;

  test('builds the two default targets on a linux-x64 machine, as before', () => {
    expect(selectTargets([], 'linux-x64', defaults, targets)).toEqual([
      'linux-x64',
      'darwin-arm64',
    ]);
  });

  test('puts the machine target first when it is not a default', () => {
    expect(selectTargets([], 'linux-arm64', defaults, targets)).toEqual([
      'linux-arm64',
      'linux-x64',
      'darwin-arm64',
    ]);
  });

  test('builds only the target named by --target, with or without the bun- prefix', () => {
    expect(
      selectTargets(
        ['--target', 'bun-linux-arm64'],
        'linux-x64',
        defaults,
        targets,
      ),
    ).toEqual(['linux-arm64']);
    expect(
      selectTargets(
        ['--target', 'linux-x64'],
        'linux-arm64',
        defaults,
        targets,
      ),
    ).toEqual(['linux-x64']);
  });

  test('refuses a target it does not know, or none', () => {
    expect(() =>
      selectTargets(
        ['--target', 'bun-windows-x64'],
        'linux-x64',
        defaults,
        targets,
      ),
    ).toThrow('bun-linux-arm64');
    expect(() =>
      selectTargets(['--target'], 'linux-x64', defaults, targets),
    ).toThrow('missing');
  });
});
