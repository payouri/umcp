import { describe, expect, test } from 'bun:test';
import { createFakePlatform, type FakeProgram } from '@umcp/platform';
import type { ServerSpec } from '../../src/config/parse.ts';
import { createLogger } from '../../src/log/logger.ts';
import { createMasker } from '../../src/log/masker.ts';
import { createAggregatedServer } from '../../src/servers/aggregated-server.ts';
import { baseEnv } from '../../src/servers/launch.ts';
import type { SnapshotStore } from '../../src/servers/snapshot-store.ts';
import { echoProgram } from './helpers.ts';

const emptyStore: SnapshotStore = {
  read: () => Promise.resolve(undefined),
  write: () => Promise.resolve(),
  remove: () => Promise.resolve(),
};

const gatewayEnv = {
  HOME: '/home/me',
  PATH: '/usr/bin',
  USER: 'me',
  LANG: 'fr_FR.UTF-8',
  XDG_RUNTIME_DIR: '/run/user/1000',
  DISPLAY: ':0',
  UMCP_TOKEN: 'bearer',
  SECRET_OF_THE_GATEWAY: 'nope',
};

async function launched(
  entry: Partial<ServerSpec>,
  options: {
    secrets?: Record<string, string>;
    programs?: Record<string, FakeProgram>;
    self?: { command: string; args: string[] };
  } = {},
) {
  const platform = createFakePlatform(
    options.programs ?? { 'echo-server': echoProgram },
  );
  const server = await createAggregatedServer({
    spec: {
      name: 'echo',
      command: 'echo-server',
      args: [],
      env: {},
      startupTimeoutMs: 60_000,
      callTimeoutMs: 300_000,
      idleTimeoutMs: 'never',
      ...entry,
    },
    secrets: (name) => options.secrets?.[name],
    platform,
    log: createLogger({ write: () => {} }),
    masker: createMasker(),
    env: baseEnv(gatewayEnv),
    self: options.self,
    store: emptyStore,
    onChange: () => {},
  });
  return { server, platform };
}

describe('the env a server receives', () => {
  test('is the SDK allow list plus LANG and XDG_RUNTIME_DIR, then the entry env with Secrets resolved', async () => {
    const { server, platform } = await launched(
      {
        env: { KEY: `\${secret:echo/KEY}`, USER: 'someone-else', PLAIN: 'p' },
      },
      { secrets: { 'echo/KEY': 'hunter2' } },
    );
    await server.call('echo', { text: 'x' });
    expect(platform.spawned[0]?.env).toEqual({
      HOME: '/home/me',
      PATH: '/usr/bin',
      USER: 'someone-else',
      LANG: 'fr_FR.UTF-8',
      XDG_RUNTIME_DIR: '/run/user/1000',
      KEY: 'hunter2',
      PLAIN: 'p',
    });
    await server.stop();
  });
});

describe(`\${VAR} in command and args`, () => {
  test('is expanded from the env the server gets, never from the Gateway own', async () => {
    const { server, platform } = await launched(
      {
        args: [
          `--user=\${USER}`,
          `--name=\${NAME:-anon}`,
          `--token=\${UMCP_TOKEN}`,
          '--lit=$HOME',
          `--key=\${KEY}`,
        ],
        env: { USER: 'bob', KEY: `\${secret:echo/KEY}` },
      },
      { secrets: { 'echo/KEY': 'hunter2' } },
    );
    await server.call('echo', { text: 'x' });
    expect(platform.spawned[0]?.args).toEqual([
      '--user=bob',
      '--name=anon',
      `--token=\${UMCP_TOKEN}`,
      '--lit=$HOME',
      '--key=hunter2',
    ]);
    await server.stop();
  });
});

describe('"command": "umcp"', () => {
  test('relaunches the running binary with the arguments after its own', async () => {
    const { server, platform } = await launched(
      { command: 'umcp', args: ['modules', 'fs'] },
      {
        self: { command: 'echo-server', args: ['/src/main.ts'] },
      },
    );
    await server.call('echo', { text: 'x' });
    expect(platform.spawned[0]?.command).toBe('echo-server');
    expect(platform.spawned[0]?.args).toEqual([
      '/src/main.ts',
      'modules',
      'fs',
    ]);
    await server.stop();
  });
});

describe('a Module entry', () => {
  const module = { command: 'umcp', args: ['modules', 'fs'] };

  test('a required variable declared empty puts it in config_missing before any launch', async () => {
    const { server, platform } = await launched(
      { ...module, env: { FS_BASE_URL: '', FS_API_KEY: 'k' } },
      { programs: { umcp: echoProgram } },
    );
    expect(server.state).toBe('config_missing');
    expect(server.missing).toEqual(['FS_BASE_URL']);
    await server.discover();
    expect(platform.spawned).toHaveLength(0);
    expect(server.discoveryError).toBeUndefined();
  });

  test('a prewarm skips it like Discovery does, with no failure recorded', async () => {
    const { server, platform } = await launched(
      { ...module, env: { FS_BASE_URL: '', FS_API_KEY: 'k' } },
      { programs: { umcp: echoProgram } },
    );
    await server.prewarm();
    expect(platform.spawned).toHaveLength(0);
    expect(server.discoveryError).toBeUndefined();
  });

  test('a variable the entry does not declare is not passed, and raises nothing', async () => {
    const { server, platform } = await launched(
      { ...module, env: { FS_BASE_URL: 'http://fs.example' } },
      { programs: { umcp: echoProgram } },
    );
    expect(server.state).toBe('sleeping');
    await server.call('echo', { text: 'x' });
    expect(platform.spawned[0]?.env.FS_BASE_URL).toBe('http://fs.example');
    expect(platform.spawned[0]?.env).not.toHaveProperty('FS_API_KEY');
    await server.stop();
  });

  test('an empty variable on a command that is not a Module is none of the Gateway business', async () => {
    const { server } = await launched({ env: { FS_BASE_URL: '' } });
    expect(server.state).toBe('sleeping');
  });
});
