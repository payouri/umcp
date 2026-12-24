import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBunPlatform } from './index.ts';

/** Each fake command appends its arguments (and stdin) to `calls`, then exits as told. */
const message = (promise: Promise<unknown>): Promise<string> =>
  promise.then(
    () => 'resolved',
    (error: unknown) => String(error),
  );

describe('commands behind the Bun platform', () => {
  let dir: string;
  const calls = () => join(dir, 'calls');
  const fake = async (name: string, body: string) => {
    const path = join(dir, name);
    await writeFile(
      path,
      `#!/bin/sh\necho "${name} $*" >> "${calls()}"\n${body}\n`,
    );
    await chmod(path, 0o755);
  };
  const platform = () =>
    createBunPlatform({ env: { PATH: `${dir}:/usr/bin:/bin` } });
  const log = async () => (await readFile(calls(), 'utf8')).trim().split('\n');

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'umcp-system-'));
    await writeFile(calls(), '');
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  test('systemd runs systemctl and loginctl for the user', async () => {
    await fake('systemctl', 'exit 0');
    await fake('loginctl', 'exit 0');
    const { systemd } = platform();
    await systemd.daemonReload();
    await systemd.enableNow('umcp.service');
    await systemd.restart('umcp.service');
    expect(await systemd.isActive('umcp.service')).toBe(true);
    await systemd.enableLinger();
    expect(await log()).toEqual([
      'systemctl --user daemon-reload',
      'systemctl --user enable --now umcp.service',
      'systemctl --user restart umcp.service',
      'systemctl --user is-active --quiet umcp.service',
      'loginctl enable-linger',
    ]);
  });

  test('a failing systemctl rejects with its message, except for an unknown unit on disable', async () => {
    await fake('systemctl', 'echo "boom" >&2; exit 1');
    expect(await message(platform().systemd.restart('umcp.service'))).toContain(
      'boom',
    );
    expect(
      await message(platform().systemd.disableNow('umcp.service')),
    ).toContain('boom');
    expect(await platform().systemd.isActive('umcp.service')).toBe(false);

    await fake(
      'systemctl',
      'echo "Unit umcp.service does not exist." >&2; exit 1',
    );
    await platform().systemd.disableNow('umcp.service');
  });

  test.each([
    ['systemd 255 (255.4-1ubuntu8.10)', 255],
    ['systemd 261 (261-1-arch)', 261],
    ['systemd 257~rc1', 257],
  ])('reads the major version of "%s"', async (line, version) => {
    await fake('systemctl', `echo '${line}'; echo '+PAM +AUDIT 999'`);
    expect(await platform().systemd.version()).toBe(version);
    expect(await log()).toEqual(['systemctl --version']);
  });

  test('gives no version when systemctl is missing, fails or says something else', async () => {
    const missing = createBunPlatform({ env: { PATH: dir } });
    expect(await missing.systemd.version()).toBeUndefined();
    await fake('systemctl', 'echo "systemd 261 (261-1-arch)"; exit 1');
    expect(await platform().systemd.version()).toBeUndefined();
    await fake('systemctl', 'echo "OpenRC 0.54"');
    expect(await platform().systemd.version()).toBeUndefined();
  });

  test('launchd bootout returns once launchd no longer knows the agent', async () => {
    const prints = join(dir, 'prints');
    await fake(
      'launchctl',
      `if [ "$1" = print ]; then
  n=$(cat "${prints}" 2>/dev/null || echo 0); echo $((n + 1)) > "${prints}"
  [ "$n" -lt 2 ] && exit 0
  echo "Could not find service" >&2; exit 113
fi
exit 0`,
    );
    const uid = process.getuid?.() ?? 0;
    await platform().launchd.bootout('dev.universal-mcp.umcp');
    expect(await log()).toEqual([
      `launchctl bootout gui/${uid}/dev.universal-mcp.umcp`,
      `launchctl print gui/${uid}/dev.universal-mcp.umcp`,
      `launchctl print gui/${uid}/dev.universal-mcp.umcp`,
      `launchctl print gui/${uid}/dev.universal-mcp.umcp`,
    ]);
  });

  test('seals and unseals the master key through systemd-creds', async () => {
    await fake(
      'systemd-creds',
      `cat >> "${join(dir, 'stdin')}"; echo "MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE=" `,
    );
    const key = new Uint8Array(32).fill(7);
    await platform().sealMasterKey(key, '/sealed/path');
    expect(await readFile(join(dir, 'stdin'), 'utf8')).toBe(
      `${Buffer.from(key).toString('base64')}\n`,
    );
    const unsealed = await platform().unsealMasterKey('/sealed/path');
    expect(unsealed).toHaveLength(32);
    expect(await log()).toEqual([
      'systemd-creds --user encrypt --name=universal-mcp-key - /sealed/path',
      'systemd-creds --user decrypt --name=universal-mcp-key /sealed/path -',
    ]);
  });

  test('claude is found in the PATH, listed and added as an http entry', async () => {
    expect(await platform().claude.available()).toBe(false);
    await fake('claude', 'exit 0');
    const { claude } = platform();
    expect(await claude.available()).toBe(true);
    expect(await claude.hasMcpEntry('umcp')).toBe(true);
    await claude.addHttpMcpEntry({
      name: 'umcp',
      url: 'http://127.0.0.1:7337/mcp',
      header: `Authorization: Bearer \${UMCP_TOKEN}`,
    });
    expect(await log()).toEqual([
      'claude mcp get umcp',
      `claude mcp add --transport http --scope user umcp http://127.0.0.1:7337/mcp --header Authorization: Bearer \${UMCP_TOKEN}`,
    ]);
  });
});
