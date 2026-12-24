import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fingerprint } from '@umcp/gateway';
import { createFakePlatform, type FakePlatform } from '@umcp/platform';
import { CommandError, UsageError } from '../usage.ts';
import { install, parseInstallArgs } from './install.ts';
import { installPaths } from './install/paths.ts';
import unit from './install/umcp.service' with { type: 'text' };

describe('parseInstallArgs', () => {
  test('defaults', () => {
    expect(parseInstallArgs([])).toEqual({
      atBoot: false,
      tokenTo: 'settings',
      noClaude: false,
    });
  });

  test('reads every option', () => {
    expect(
      parseInstallArgs(['--at-boot', '--token-to', 'stdout', '--no-claude']),
    ).toEqual({ atBoot: true, tokenTo: 'stdout', noClaude: true });
  });

  test('rejects an unknown token target', () => {
    expect(() => parseInstallArgs(['--token-to', 'file'])).toThrow(UsageError);
  });
});

describe('the embedded unit', () => {
  test('loads the sealed credential and starts the service', () => {
    expect(unit).toContain('LoadCredentialEncrypted=universal-mcp-key');
    expect(unit).toContain('ExecStart=%h/.local/bin/umcp serve --port 7337');
    expect(unit).toContain('Type=exec');
    expect(unit).toContain('WatchdogSec=30s');
    expect(unit).toContain('NotifyAccess=all');
    expect(unit).toContain('WantedBy=default.target');
  });

  // Spec 14.2: a capability dropped from the bounding set makes smaps_rollup unreadable.
  test('sandboxes the service without touching capabilities or cgroups', () => {
    const directives = unit
      .split('\n')
      .filter((line) => line !== '' && !line.startsWith('#'));
    expect(directives).toContain('NoNewPrivileges=yes');
    expect(directives).toContain('ProtectSystem=strict');
    // strict leaves the home to ProtectHome=: without it the whole home is writable.
    expect(directives).toContain('ProtectHome=read-only');
    // Older user managers map StateDirectory= to $XDG_CONFIG_HOME: the state dir needs its own line.
    expect(directives).toContain(
      'ReadWritePaths=-%h/.local/state/universal-mcp',
    );
    // mongodb-mcp-server writes its logs and exports there, and exits when it cannot.
    expect(directives).toContain('ReadWritePaths=-%h/.mongodb/mongodb-mcp');
    // The user's shell executes code from these: a server writing there leaves the sandbox.
    const writable = directives.filter((line) =>
      line.startsWith('ReadWritePaths='),
    );
    for (const execPath of [
      '%h/.npm',
      '%h/.cache',
      '%h/.cache/uv',
      '%h/.local/share/uv',
      '%h/.local/share/heroku',
      '%h/.docker',
      '%h/.mongodb',
    ]) {
      expect(writable).not.toContain(`ReadWritePaths=-${execPath}`);
      expect(writable).not.toContain(`ReadWritePaths=${execPath}`);
    }
    for (const forbidden of [
      'CapabilityBoundingSet=',
      'AmbientCapabilities=',
      'ProtectControlGroups=',
      'MemoryDenyWriteExecute=',
    ]) {
      expect(directives.some((line) => line.startsWith(forbidden))).toBe(false);
    }
  });
});

const failure = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => undefined,
    (error: unknown) => error,
  );

const readJson = async (path: string): Promise<unknown> =>
  JSON.parse(await readFile(path, 'utf8'));

describe('install', () => {
  let home: string;
  let binary: string;
  let output: string;
  const print = (text: string) => {
    output += text;
  };
  const paths = () => installPaths(home);
  const run = (args: string[], platform: FakePlatform = createFakePlatform()) =>
    install(args, { platform, env: {}, home, binary, print });
  const token = () => /shown once: (umcp_\S+)/.exec(output)?.[1];

  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'umcp-install-'));
    binary = join(home, 'built-umcp');
    await writeFile(binary, 'binary v1');
    output = '';
  });
  afterEach(() => rm(home, { recursive: true, force: true }));

  test('does its seven steps in order, each one done before the next', async () => {
    const platform = createFakePlatform();
    const seen: Record<string, boolean[]> = {};
    const marks = () => [
      existsSync(paths().binary),
      existsSync(paths().unit),
      existsSync(paths().sealedKey),
      existsSync(paths().claudeSettings),
      existsSync(join(home, '.config', 'universal-mcp', 'config.jsonc')),
    ];
    const watched = {
      ...platform,
      claude: {
        ...platform.claude,
        addHttpMcpEntry: (
          entry: Parameters<typeof platform.claude.addHttpMcpEntry>[0],
        ) => {
          seen.claude = marks();
          return platform.claude.addHttpMcpEntry(entry);
        },
      },
      systemd: {
        ...platform.systemd,
        daemonReload: () => {
          seen.reload = [...marks(), platform.claudeAdded.length === 1];
          return platform.systemd.daemonReload();
        },
      },
    };
    expect(await run([], watched as FakePlatform)).toBe(0);

    expect(seen.claude).toEqual([true, true, true, true, true]);
    expect(seen.reload).toEqual([true, true, true, true, true, true]);
    expect(platform.systemdCalls).toEqual([
      'daemon-reload',
      'enable --now umcp.service',
    ]);
    expect(await readFile(paths().binary, 'utf8')).toBe('binary v1');
    expect((await stat(paths().binary)).mode & 0o777).toBe(0o755);
    expect(await readFile(paths().unit, 'utf8')).toBe(unit);
    expect(platform.sealedPaths).toEqual([paths().sealedKey]);
  });

  test('stores the Jeton fingerprint in the Vault and the Jeton in the settings', async () => {
    await run([]);
    const value = token();
    expect(value).toBeDefined();
    const vaultFile = join(
      home,
      '.local',
      'share',
      'universal-mcp',
      'secrets.json',
    );
    expect(await readJson(vaultFile)).toMatchObject({
      tokens: { 'claude-code': { hash: fingerprint(value ?? '') } },
    });
    expect(await readFile(vaultFile, 'utf8')).not.toContain(value ?? '');
    expect(await readJson(paths().claudeSettings)).toMatchObject({
      env: { UMCP_TOKEN: value },
    });
  });

  test('keeps the other keys of the Claude Code settings', async () => {
    await mkdir(join(home, '.claude'), { recursive: true });
    await writeFile(
      paths().claudeSettings,
      JSON.stringify({ theme: 'dark', env: { KEEP: '1' } }),
    );
    await run([]);
    expect(await readJson(paths().claudeSettings)).toEqual({
      theme: 'dark',
      env: { KEEP: '1', UMCP_TOKEN: token() },
    });
  });

  test('leaves settings that are not JSON alone', async () => {
    await mkdir(join(home, '.claude'), { recursive: true });
    await writeFile(paths().claudeSettings, '{ nope');
    expect(await failure(run([]))).toBeInstanceOf(CommandError);
    expect(await readFile(paths().claudeSettings, 'utf8')).toBe('{ nope');
  });

  test('creates the credstore directory before sealing the master key', async () => {
    const platform = createFakePlatform();
    const directoryAtSeal: boolean[] = [];
    const watched = {
      ...platform,
      sealMasterKey: (key: Uint8Array, path: string) => {
        directoryAtSeal.push(existsSync(dirname(path)));
        return platform.sealMasterKey(key, path);
      },
    };
    expect(await run([], watched as FakePlatform)).toBe(0);

    expect(directoryAtSeal).toEqual([true]);
    expect((await stat(dirname(paths().sealedKey))).mode & 0o777).toBe(0o700);
  });

  test('leaves settings whose env is not an object alone', async () => {
    await mkdir(join(home, '.claude'), { recursive: true });
    const text = JSON.stringify({ env: 'nope' });
    await writeFile(paths().claudeSettings, text);
    expect(await failure(run([]))).toBeInstanceOf(CommandError);
    expect(await readFile(paths().claudeSettings, 'utf8')).toBe(text);
  });

  test('--token-to environment.d writes a 0600 file', async () => {
    await run(['--token-to', 'environment.d']);
    expect(await readFile(paths().environmentFile, 'utf8')).toBe(
      `UMCP_TOKEN=${token()}\n`,
    );
    expect((await stat(paths().environmentFile)).mode & 0o777).toBe(0o600);
    expect(existsSync(paths().claudeSettings)).toBe(false);
  });

  test('--token-to stdout writes the Jeton nowhere', async () => {
    await run(['--token-to', 'stdout']);
    expect(token()).toBeDefined();
    expect(existsSync(paths().claudeSettings)).toBe(false);
    expect(existsSync(paths().environmentFile)).toBe(false);
  });

  test('adds the claude entry with the bearer left for Claude Code to expand', async () => {
    const platform = createFakePlatform();
    await run([], platform);
    expect(platform.claudeAdded).toEqual([
      {
        name: 'umcp',
        url: 'http://127.0.0.1:7337/mcp',
        header: `Authorization: Bearer \${UMCP_TOKEN}`,
      },
    ]);
  });

  test('prints the command when claude is not in the PATH', async () => {
    const platform = createFakePlatform({}, { claudeAvailable: false });
    await run([], platform);
    expect(platform.claudeAdded).toEqual([]);
    expect(output).toContain(
      `claude mcp add --transport http --scope user umcp http://127.0.0.1:7337/mcp \\\n  --header 'Authorization: Bearer \${UMCP_TOKEN}'`,
    );
  });

  test('does not add an entry that exists', async () => {
    const platform = createFakePlatform({}, { claudeEntries: ['umcp'] });
    await run([], platform);
    expect(platform.claudeAdded).toEqual([]);
  });

  test('--no-claude skips the entry and the command', async () => {
    const platform = createFakePlatform();
    await run(['--no-claude'], platform);
    expect(platform.claudeAdded).toEqual([]);
    expect(output).not.toContain('claude mcp add');
  });

  test('--at-boot enables linger, and nothing else does', async () => {
    const without = createFakePlatform();
    await run([], without);
    expect(without.systemdCalls).not.toContain('enable-linger');
    const platform = createFakePlatform();
    await run(['--at-boot'], platform);
    expect(platform.systemdCalls).toContain('enable-linger');
  });

  test('a second run updates: same key, same Jeton, binary replaced, service restarted', async () => {
    const platform = createFakePlatform();
    await run([], platform);
    const firstKey = await readFile(paths().sealedKey, 'utf8');
    const firstToken = token();
    await writeFile(binary, 'binary v2');
    output = '';
    await run([], platform);

    expect(await readFile(paths().sealedKey, 'utf8')).toBe(firstKey);
    expect(platform.sealedPaths).toHaveLength(1);
    expect(token()).toBeUndefined();
    expect(await readJson(paths().claudeSettings)).toMatchObject({
      env: { UMCP_TOKEN: firstToken },
    });
    expect(await readFile(paths().binary, 'utf8')).toBe('binary v2');
    expect(platform.systemdCalls.slice(2)).toEqual([
      'daemon-reload',
      'restart umcp.service',
    ]);
    expect(platform.claudeAdded).toHaveLength(1);
  });

  test.each([
    [255, 'found 255'],
    [null, 'no version'],
  ])('refuses systemd %p before it writes anything', async (version, found) => {
    const platform = createFakePlatform({}, { systemdVersion: version });
    const error = await failure(run([], platform));
    expect(error).toBeInstanceOf(CommandError);
    expect(String(error)).toContain('systemd 256');
    expect(String(error)).toContain(found);
    expect(String(error)).toContain('docs/docker.md');

    expect(await readdir(home, { recursive: true })).toEqual(['built-umcp']);
    expect(platform.sealedPaths).toEqual([]);
    expect(platform.systemdCalls).toEqual([]);
    expect(platform.claudeAdded).toEqual([]);
    expect(output).toBe('');
  });

  test('installs on systemd 256, the oldest it takes', async () => {
    const platform = createFakePlatform({}, { systemdVersion: 256 });
    expect(await run([], platform)).toBe(0);
  });

  test('refuses to install the bun runtime', async () => {
    const error = await failure(
      install([], { platform: createFakePlatform(), env: {}, home, print }),
    );
    expect(error).toBeInstanceOf(CommandError);
    expect(String(error)).toContain('compiled binary');
  });
});
