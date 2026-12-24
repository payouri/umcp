import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakePlatform } from '@umcp/platform';
import { install } from './install.ts';
import { installPaths } from './install/paths.ts';
import { parseUninstallArgs, uninstall } from './uninstall.ts';

describe('parseUninstallArgs', () => {
  test('purge is off by default', () => {
    expect(parseUninstallArgs([])).toEqual({ purge: false });
    expect(parseUninstallArgs(['--purge'])).toEqual({ purge: true });
  });
});

describe('uninstall', () => {
  let home: string;
  const print = () => {};
  const paths = () => installPaths(home);
  const kept = () => [
    join(home, '.config', 'universal-mcp', 'config.jsonc'),
    join(home, '.local', 'share', 'universal-mcp', 'secrets.json'),
    paths().sealedKey,
  ];

  const installed = async () => {
    const platform = createFakePlatform();
    const binary = join(home, 'built-umcp');
    await writeFile(binary, 'binary');
    await install(['--at-boot'], { platform, env: {}, home, binary, print });
    platform.systemdCalls.length = 0;
    return platform;
  };

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'umcp-uninstall-'));
  });
  afterEach(() => rm(home, { recursive: true, force: true }));

  test('removes the unit and the binary, keeps the rest, leaves linger alone', async () => {
    const platform = await installed();
    expect(await uninstall([], { platform, env: {}, home, print })).toBe(0);

    expect(existsSync(paths().unit)).toBe(false);
    expect(existsSync(paths().binary)).toBe(false);
    for (const path of kept()) expect(existsSync(path)).toBe(true);
    expect(platform.activeUnits.has('umcp.service')).toBe(false);
    expect(platform.systemdCalls).toEqual([
      'disable --now umcp.service',
      'daemon-reload',
    ]);
  });

  // What a half-done install left on such a machine still has to go.
  test.each([255, null])('works on systemd %p', async (systemdVersion) => {
    await installed();
    const platform = createFakePlatform({}, { systemdVersion });
    expect(await uninstall([], { platform, env: {}, home, print })).toBe(0);
    expect(existsSync(paths().unit)).toBe(false);
    expect(existsSync(paths().binary)).toBe(false);
  });

  test('--purge erases everything once confirmed', async () => {
    const platform = await installed();
    const code = await uninstall(['--purge'], {
      platform,
      env: {},
      home,
      print,
      confirm: () => Promise.resolve(true),
    });
    expect(code).toBe(0);
    expect(existsSync(paths().binary)).toBe(false);
    for (const path of kept()) expect(existsSync(path)).toBe(false);
  });

  test('--purge removes nothing when declined', async () => {
    const platform = await installed();
    const code = await uninstall(['--purge'], {
      platform,
      env: {},
      home,
      print,
      confirm: () => Promise.resolve(false),
    });
    expect(code).toBe(1);
    expect(existsSync(paths().binary)).toBe(true);
    expect(existsSync(paths().unit)).toBe(true);
    expect(platform.systemdCalls).toEqual([]);
    for (const path of kept()) expect(existsSync(path)).toBe(true);
  });

  test('names the Coffre by its glossary term, never "Vault"', async () => {
    const said: string[] = [];
    const capture = (text: string) => {
      said.push(text);
    };
    const purgePlatform = await installed();
    await uninstall(['--purge'], {
      platform: purgePlatform,
      env: {},
      home,
      print: capture,
      confirm: (question) => {
        said.push(question);
        return Promise.resolve(true);
      },
    });
    const keepPlatform = await installed();
    await uninstall([], {
      platform: keepPlatform,
      env: {},
      home,
      print: capture,
    });

    const output = said.join('\n');
    expect(output).toContain('the Coffre');
    expect(output).not.toMatch(/vault/i);
  });

  test('is a no-op on a machine where nothing is installed', async () => {
    const platform = createFakePlatform();
    expect(await uninstall([], { platform, env: {}, home, print })).toBe(0);
  });
});
