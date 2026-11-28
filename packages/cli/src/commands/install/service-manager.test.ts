import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakePlatform } from '@umcp/platform';
import { installPaths } from './paths.ts';
import { serviceManager } from './service-manager.ts';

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
