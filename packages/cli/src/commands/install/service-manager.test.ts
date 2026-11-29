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
import { serviceManager, writablePaths } from './service-manager.ts';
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
    const dirs = writablePaths(unit, home);
    expect(dirs).toContain(join(home, '.local', 'state', 'universal-mcp'));
    expect(dirs).toContain(join(home, '.mongodb', 'mongodb-mcp'));
    for (const dir of dirs) {
      expect((await stat(dir)).isDirectory()).toBe(true);
    }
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
