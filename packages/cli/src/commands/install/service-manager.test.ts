import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createFakePlatform } from '@umcp/platform';
import { installPaths } from './paths.ts';
import {
  serviceManager,
  WRITABLE_FILES,
  writablePaths,
} from './service-manager.ts';
import unit from './umcp.service' with { type: 'text' };

describe('serviceManager', () => {
  let home: string;
  const print = () => undefined;

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'umcp-service-'));
  });
  afterEach(() => rm(home, { recursive: true, force: true }));

  test('drives only systemd on Linux', async () => {
    const platform = createFakePlatform({}, { os: 'linux' });
    const service = serviceManager(platform, installPaths(home));
    await service.write();
    await service.start(false, print);
    await service.remove();
    expect(platform.systemdCalls.length).toBeGreaterThan(0);
    expect(platform.launchdCalls).toEqual([]);
  });

  test('replaces a unit installed by an older version', async () => {
    const paths = installPaths(home);
    await mkdir(dirname(paths.unit), { recursive: true });
    await writeFile(paths.unit, '[Service]\nType=exec\n');
    const platform = createFakePlatform({}, { os: 'linux' });
    await serviceManager(platform, paths).write();
    expect(await readFile(paths.unit, 'utf8')).toBe(unit);
  });

  // Spec 14.2: a ReadWritePaths= missing at start is skipped, and its parent stays read-only.
  test('creates every writable path of the unit before it starts', async () => {
    const platform = createFakePlatform({}, { os: 'linux' });
    await serviceManager(platform, installPaths(home)).write();
    const paths = writablePaths(unit, home);
    expect(paths).toContain(join(home, '.local', 'state', 'universal-mcp'));
    expect(paths).toContain(join(home, '.mongodb', 'mongodb-mcp'));
    for (const path of paths) {
      const isFile = WRITABLE_FILES.some((file) => path === join(home, file));
      expect((await stat(path)).isFile()).toBe(isFile);
      expect((await stat(path)).isDirectory()).toBe(!isFile);
    }
  });

  // The heroku REPL writes these at the root of the home, in place.
  test('lists the writable files in the unit and keeps what they hold', async () => {
    const paths = writablePaths(unit, home);
    expect(WRITABLE_FILES).toEqual([
      '.heroku_repl_history',
      '.heroku_repl_state',
    ]);
    for (const file of WRITABLE_FILES) {
      expect(paths).toContain(join(home, file));
    }
    await writeFile(join(home, '.heroku_repl_state'), '{"app":"x"}');
    const platform = createFakePlatform({}, { os: 'linux' });
    await serviceManager(platform, installPaths(home)).write();
    expect(await readFile(join(home, '.heroku_repl_state'), 'utf8')).toBe(
      '{"app":"x"}',
    );
    expect(await readFile(join(home, '.heroku_repl_history'), 'utf8')).toBe('');
    expect((await stat(join(home, '.heroku_repl_history'))).mode & 0o777).toBe(
      0o600,
    );
  });

  test('drives only launchd on macOS', async () => {
    const platform = createFakePlatform({}, { os: 'darwin' });
    const service = serviceManager(platform, installPaths(home));
    await service.write();
    await service.start(false, print);
    await service.remove();
    expect(platform.launchdCalls.length).toBeGreaterThan(0);
    expect(platform.systemdCalls).toEqual([]);
  });
});
