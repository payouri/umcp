import { describe, expect, test } from 'bun:test';
import { RUNTIMES, runtimeDirName, runtimeTarget } from './runtimes.ts';

describe('RUNTIMES', () => {
  test('pins node with its npm and uv, each build with a SHA-256 and an https URL', () => {
    expect(RUNTIMES.node.npm).toMatch(/^\d+\.\d+\.\d+$/);
    for (const name of ['node', 'uv'] as const) {
      const release = RUNTIMES[name];
      expect(release.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(Object.keys(release.archives).sort()).toEqual([
        'darwin-arm64',
        'linux-arm64',
        'linux-x64',
      ]);
      for (const archive of Object.values(release.archives)) {
        expect(archive.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(archive.url).toStartWith('https://');
        expect(archive.url).toContain(release.version);
      }
    }
  });

  test('names a runtime directory after its pinned version', () => {
    expect(runtimeDirName('node', RUNTIMES)).toBe(
      `node-${RUNTIMES.node.version}`,
    );
  });
});

describe('runtimeTarget', () => {
  test('maps Linux on x64 and arm64, macOS on arm64, and nothing else', () => {
    expect(runtimeTarget('linux', 'x64')).toBe('linux-x64');
    expect(runtimeTarget('linux', 'arm64')).toBe('linux-arm64');
    expect(runtimeTarget('linux', 'ia32')).toBeUndefined();
    expect(runtimeTarget('darwin', 'arm64')).toBe('darwin-arm64');
    expect(runtimeTarget('darwin', 'x64')).toBeUndefined();
    expect(runtimeTarget('win32', 'x64')).toBeUndefined();
  });
});
