import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakePlatform } from '@umcp/platform';
import { UsageError } from '../usage.ts';
import { install } from './install.ts';
import { AGENT_LABEL, installPaths } from './install/paths.ts';
import { renderPlist } from './install/plist.ts';
import { uninstall } from './uninstall.ts';

describe('the LaunchAgent plist', () => {
  const plist = renderPlist({
    binary: '/Users/me/.local/bin/umcp',
    log: '/Users/me/Library/Logs/universal-mcp.log',
    port: 7337,
  });

  test('starts umcp serve at load and keeps it alive', () => {
    expect(plist).toContain(
      `<key>Label</key>\n  <string>${AGENT_LABEL}</string>`,
    );
    expect(plist).toContain('<string>/Users/me/.local/bin/umcp</string>');
    expect(plist).toContain('<string>serve</string>');
    expect(plist).toContain('<key>RunAtLoad</key>\n  <true/>');
    expect(plist).toContain('<key>KeepAlive</key>\n  <true/>');
  });

  test('points the service at the Keychain for its master key', () => {
    expect(plist).toContain('<key>UMCP_KEY_SOURCE</key>');
    expect(plist).toContain('<string>keychain</string>');
  });

  test('escapes a path that holds XML characters', () => {
    const odd = renderPlist({ binary: '/Users/a&b/umcp', log: '/l', port: 1 });
    expect(odd).toContain('<string>/Users/a&amp;b/umcp</string>');
  });
});

describe('install and uninstall on macOS', () => {
  let home: string;
  let binary: string;
  let output: string;
  const print = (text: string) => {
    output += text;
  };
  const paths = () => installPaths(home);
  const darwin = () =>
    createFakePlatform({}, { os: 'darwin', systemdVersion: null });

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'umcp-install-mac-'));
    binary = join(home, 'built-umcp');
    await writeFile(binary, 'binary v1');
    output = '';
  });
  afterEach(() => rm(home, { recursive: true, force: true }));

  test('writes the plist, takes the key from the Keychain and loads the agent', async () => {
    const platform = darwin();
    expect(await install([], { platform, env: {}, home, binary, print })).toBe(
      0,
    );

    expect(await readFile(paths().plist, 'utf8')).toBe(
      renderPlist({
        binary: paths().binary,
        log: paths().log,
        port: 7337,
      }),
    );
    expect(platform.keychainHasKey).toBe(true);
    expect(platform.sealedPaths).toEqual([]);
    expect(existsSync(paths().unit)).toBe(false);
    expect(platform.systemdCalls).toEqual([]);
    expect(platform.launchdCalls).toEqual([
      `bootout ${AGENT_LABEL}`,
      `bootstrap ${paths().plist}`,
    ]);
    expect(output).toContain(`agent ${AGENT_LABEL} is running`);
  });

  test('a second install reloads the agent so it reads the new plist', async () => {
    const platform = darwin();
    await install(['--no-claude'], { platform, env: {}, home, binary, print });
    platform.launchdCalls.length = 0;
    await install(['--no-claude'], { platform, env: {}, home, binary, print });
    expect(platform.launchdCalls).toEqual([
      `bootout ${AGENT_LABEL}`,
      `bootstrap ${paths().plist}`,
    ]);
  });

  test('refuses environment.d, which macOS does not have', async () => {
    const error = await install(['--token-to', 'environment.d'], {
      platform: darwin(),
      env: {},
      home,
      binary,
      print,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UsageError);
  });

  test('uninstall unloads the agent and removes the plist and the binary', async () => {
    const platform = darwin();
    await install(['--no-claude'], { platform, env: {}, home, binary, print });
    platform.launchdCalls.length = 0;
    expect(await uninstall([], { platform, env: {}, home, print })).toBe(0);
    expect(platform.launchdCalls).toEqual([`bootout ${AGENT_LABEL}`]);
    expect(existsSync(paths().plist)).toBe(false);
    expect(existsSync(paths().binary)).toBe(false);
    expect(platform.keychainHasKey).toBe(true);
  });

  test('uninstall --purge also removes the Keychain item', async () => {
    const platform = darwin();
    await install(['--no-claude'], { platform, env: {}, home, binary, print });
    await uninstall(['--purge'], {
      platform,
      env: {},
      home,
      print,
      confirm: () => Promise.resolve(true),
    });
    expect(platform.keychainHasKey).toBe(false);
  });
});
