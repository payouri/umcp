import { afterEach, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFakePlatform } from '@umcp/platform';
import type { ServerSpec } from '../../src/config/parse.ts';
import { InstallError } from '../../src/launch/managed.ts';
import { RUNTIMES, runtimeTarget } from '../../src/launch/runtimes.ts';
import { createLogger } from '../../src/log/logger.ts';
import { createMasker } from '../../src/log/masker.ts';
import { createAggregatedServer } from '../../src/servers/aggregated-server.ts';
import type { SnapshotStore } from '../../src/servers/snapshot-store.ts';
import {
  echoProgram,
  editConfig,
  type Harness,
  startHarness,
} from './helpers.ts';

const harnesses: Harness[] = [];
const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(harnesses.splice(0).map((harness) => harness.close()));
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

const problemOf = (harness: Harness, code: string) =>
  harness.gateway.problems().find((problem) => problem.code === code);

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

const tempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'umcp-managed-it-'));
  dirs.push(dir);
  return dir;
};

const store = (dir: string, ...rest: string[]) =>
  join(dir, 'universal-mcp', ...rest);
const nodeBin = (dir: string) =>
  store(dir, 'runtimes', `node-${RUNTIMES.node.version}`, 'bin');

const HEROKU = {
  command: 'npx',
  args: [
    '-y',
    '-p',
    '@heroku/mcp-server@1.2.13',
    '-p',
    'heroku@11.12.1',
    'heroku-mcp-server',
  ],
};

describe('an npx entry through the Gateway', () => {
  test('the heroku entry of the example Config gets a PATH that puts the pinned CLI first', async () => {
    const dir = await tempDir();
    const harness = await startHarness(
      { heroku: HEROKU },
      { 'heroku-mcp-server': echoProgram },
      { dir },
    );
    harnesses.push(harness);
    await (
      await harness.connect()
    ).callTool({
      name: 'heroku_echo',
      arguments: { text: 'x' },
    });

    const spawned = harness.platform.spawned;
    // Discovery starts it, then the call does: both with the same PATH.
    expect(spawned.length).toBeGreaterThan(0);
    // Not npx: the executable itself, with nothing else in front of it.
    expect(spawned[0]?.command).toBe('heroku-mcp-server');
    expect(spawned[0]?.args).toEqual([]);
    expect(spawned[0]?.env.PATH).toBe(
      [
        store(
          dir,
          'packages',
          '@heroku',
          'mcp-server@1.2.13',
          'node_modules',
          '.bin',
        ),
        store(dir, 'packages', 'heroku@11.12.1', 'node_modules', '.bin'),
        nodeBin(dir),
        '/bin',
      ].join(':'),
    );
    const path = (spawned[0]?.env.PATH ?? '').split(':');
    expect(
      path.indexOf(
        store(dir, 'packages', 'heroku@11.12.1', 'node_modules', '.bin'),
      ),
    ).toBeLessThan(path.indexOf('/bin'));

    // node once, then each package once, all by npm install --prefix.
    expect(
      harness.platform.downloads.map((download) => download.sha256),
    ).toEqual([RUNTIMES.node.archives[runtimeTarget() ?? '']?.sha256 ?? '']);
    expect(
      harness.platform.runs
        .filter((run) => run.args[0] === 'install')
        .map((run) => run.args.at(-1)),
    ).toEqual(['@heroku/mcp-server@1.2.13', 'heroku@11.12.1']);
  });

  test('two entries that share a package install it once, then start with no network', async () => {
    const dir = await tempDir();
    const harness = await startHarness(
      {
        a: { command: 'npx', args: ['-y', '-p', 'shared@1.0.0', 'tool-a'] },
        b: { command: 'npx', args: ['-y', '-p', 'shared@1.0.0', 'tool-b'] },
      },
      { 'tool-a': echoProgram, 'tool-b': echoProgram },
      { dir },
    );
    harnesses.push(harness);
    expect(
      harness.platform.runs.filter((run) => run.args[0] === 'install'),
    ).toHaveLength(1);

    // Another start of the same store: the Snapshots exist, a call launches.
    const before = harness.platform.runs.length;
    await (
      await harness.connect()
    ).callTool({
      name: 'a_echo',
      arguments: { text: 'x' },
    });
    expect(harness.platform.runs).toHaveLength(before);
  });

  test('a form it does not read is launched as written, with the wrapper and the managed node, and raises the Problem', async () => {
    const dir = await tempDir();
    const harness = await startHarness(
      { odd: { command: 'npx', args: ['-y', '--no-install', 'pkg'] } },
      { npx: echoProgram },
      { dir },
    );
    harnesses.push(harness);
    expect(harness.platform.spawned[0]?.command).toBe('npx');
    expect(harness.platform.spawned[0]?.args).toEqual([
      '-y',
      '--no-install',
      'pkg',
    ]);
    // Under systemd --user the host has no npx: the managed node brings one.
    expect(harness.platform.spawned[0]?.env.PATH).toBe(
      [nodeBin(dir), '/bin'].join(':'),
    );
    // The start sweeps its labelled containers first: not what this test is about.
    expect(
      harness.platform.runs
        .map((run) => run.command)
        .filter((command) => command !== 'docker'),
    ).toEqual(['tar']);
    expect(problemOf(harness, 'launched_with_wrapper')).toMatchObject({
      severity: 'warning',
      carrier: { kind: 'entry', name: 'odd' },
    });
  });

  test('an entry the Gateway reads raises no wrapper Problem', async () => {
    const dir = await tempDir();
    const harness = await startHarness(
      { heroku: HEROKU },
      { 'heroku-mcp-server': echoProgram },
      { dir },
    );
    harnesses.push(harness);
    expect(
      harness.gateway.problems().map((problem) => problem.code),
    ).not.toContain('launched_with_wrapper');
  });

  test('a range or a tag is an input error: the entry is invalid and nothing is installed', async () => {
    const harness = await startHarness(
      { ranged: { command: 'npx', args: ['-y', 'pkg@^3'] } },
      {},
    );
    harnesses.push(harness);
    const invalid = problemOf(harness, 'entry_invalid');
    expect(invalid?.carrier).toEqual({ kind: 'entry', name: 'ranged' });
    expect(invalid?.message).toContain('exact version');
    expect(
      harness.platform.runs.filter((run) => run.command !== 'docker'),
    ).toEqual([]);
  });

  test('a failed install counts as a failure to start, with npm output as the end of stderr', async () => {
    const dir = await tempDir();
    const harness = await startHarness(
      { broken: { command: 'npx', args: ['-y', '-p', 'pkg@1.0.0', 'tool'] } },
      { tool: echoProgram },
      {
        dir,
        platform: {
          run: (run) =>
            run.args[0] === 'install'
              ? { code: 1, output: 'npm ERR! network\n' }
              : { code: 0, output: '' },
        },
      },
    );
    harnesses.push(harness);
    expect(harness.platform.spawned).toEqual([]);
    expect(problemOf(harness, 'discovery_failed')?.message).toContain(
      'npm install of pkg@1.0.0 failed',
    );
    // The folder of a failed install does not stay to pass for a good one.
    expect(await exists(store(dir, 'packages', 'pkg@1.0.0'))).toBe(false);
  });
});

describe('"command": "node"', () => {
  test('runs the managed node, with its folder first in PATH', async () => {
    const dir = await tempDir();
    const node = join(nodeBin(dir), 'node');
    const harness = await startHarness(
      { coolify: { command: 'node', args: ['/clone/build/index.js'] } },
      { [node]: echoProgram },
      { dir },
    );
    harnesses.push(harness);
    expect(harness.platform.spawned[0]?.command).toBe(node);
    expect(harness.platform.spawned[0]?.args).toEqual([
      '/clone/build/index.js',
    ]);
    expect(harness.platform.spawned[0]?.env.PATH).toBe(`${nodeBin(dir)}:/bin`);
  });

  test('does not fall back on the node of the machine when the download fails', async () => {
    const harness = await startHarness(
      { coolify: { command: 'node', args: ['x.js'] } },
      { node: echoProgram },
      {
        platform: {
          download: () => {
            throw new Error('offline');
          },
        },
      },
    );
    harnesses.push(harness);
    expect(harness.platform.spawned).toEqual([]);
    expect(problemOf(harness, 'discovery_failed')?.message).toContain(
      'download of node',
    );
  });
});

describe('the sweep after a Config change', () => {
  test('deletes the package of an entry that was removed', async () => {
    const dir = await tempDir();
    const harness = await startHarness(
      { heroku: HEROKU },
      { 'heroku-mcp-server': echoProgram },
      { dir },
    );
    harnesses.push(harness);
    const folder = store(dir, 'packages', 'heroku@11.12.1');
    expect(await exists(folder)).toBe(true);

    await editConfig(harness, { mcpServers: {} });

    expect(await exists(folder)).toBe(false);
    expect(await exists(nodeBin(dir))).toBe(false);
  });
});

describe('the sweep at startup', () => {
  test('leaves the store alone while the Config cannot be read', async () => {
    const dir = await tempDir();
    const first = await startHarness(
      { heroku: HEROKU },
      { 'heroku-mcp-server': echoProgram },
      { dir },
    );
    await first.close();
    const folder = store(dir, 'packages', 'heroku@11.12.1');
    const node = store(dir, 'runtimes', `node-${RUNTIMES.node.version}`);
    expect(await exists(folder)).toBe(true);
    expect(await exists(node)).toBe(true);

    const harness = await startHarness(
      {},
      { 'heroku-mcp-server': echoProgram },
      { dir, configText: '{ "mcpServers": { "heroku": ' },
    );
    harnesses.push(harness);

    expect(await exists(folder)).toBe(true);
    expect(await exists(node)).toBe(true);
  });
});

describe('the end of stderr of a failed install', () => {
  const emptyStore: SnapshotStore = {
    read: () => Promise.resolve(undefined),
    write: () => Promise.resolve(),
    remove: () => Promise.resolve(),
  };

  test('is the output of npm, masked', async () => {
    const masker = createMasker();
    masker.learn([{ name: 'tok', value: 'hunter2hunter2' }]);
    const spec: ServerSpec = {
      name: 'x',
      command: 'npx',
      args: ['pkg@1.0.0'],
      env: {},
      startupTimeoutMs: 60_000,
      callTimeoutMs: 60_000,
      idleTimeoutMs: 'never',
    };
    const server = await createAggregatedServer({
      spec,
      platform: createFakePlatform({}),
      log: createLogger({ write: () => {} }),
      masker,
      env: {},
      managed: {
        prepare: () =>
          Promise.reject(
            new InstallError('npm install failed (1)', [
              'npm ERR! token hunter2hunter2 rejected',
            ]),
          ),
        pinImage: () => Promise.reject(new Error('unused')),
        fetchLatest: () => Promise.reject(new Error('unused')),
        sweep: () => Promise.resolve(),
      },
      store: emptyStore,
      onChange: () => {},
    });
    await server.discover();
    expect(server.discoveryError).toContain('npm install failed');
    expect(server.lastCrash?.stderrTail).toEqual([
      'npm ERR! token «secret:tok» rejected',
    ]);
    expect(server.lastCrash?.stderrTail.join()).not.toContain('hunter2hunter2');
    expect(server.lastCrash?.cause).toBe('start');
    await server.stop();
  });
});

describe('a docker entry that follows a tag', () => {
  test('runs at the digest of its tag, with the argv built once from the plan', async () => {
    const digest = `sha256:${'c'.repeat(64)}`;
    const platform = createFakePlatform({ docker: echoProgram });
    const pinned: string[] = [];
    const spec: ServerSpec = {
      name: 'g',
      command: 'docker',
      args: ['run', '-m', '128m', '-e', 'A=1', 'mcp/grafana:1.2', 'stdio'],
      env: {},
      memoryMax: '256M',
      startupTimeoutMs: 60_000,
      callTimeoutMs: 60_000,
      idleTimeoutMs: 'never',
    };
    const server = await createAggregatedServer({
      spec,
      platform,
      log: createLogger({ write: () => {} }),
      masker: createMasker(),
      env: {},
      managed: {
        prepare: () =>
          Promise.reject(new Error('a docker run is not prepared')),
        pinImage: (image) => {
          pinned.push(image);
          return Promise.resolve(`mcp/grafana@${digest}`);
        },
        fetchLatest: () => Promise.reject(new Error('unused')),
        sweep: () => Promise.resolve(),
      },
      store: {
        read: () => Promise.resolve(undefined),
        write: () => Promise.resolve(),
        remove: () => Promise.resolve(),
      },
      onChange: () => {},
    });
    await server.discover();
    expect(server.discoveryError).toBeUndefined();
    expect(pinned).toEqual(['mcp/grafana:1.2']);
    expect(platform.spawned[0]?.args).toEqual([
      'run',
      '-i',
      '--rm',
      '--name',
      'umcp-local-g-1',
      '--label',
      'umcp.gateway=local',
      '-m',
      '256M',
      '-e',
      'A=1',
      `mcp/grafana@${digest}`,
      'stdio',
    ]);
    await server.stop();
  });
});

describe('a uvx entry through the Gateway', () => {
  test('gets a venv per package, uv from the pinned archive, and starts the executable itself', async () => {
    const dir = await tempDir();
    const venv = (name: string) => store(dir, 'packages', 'pypi', name);
    const uvDir = store(dir, 'runtimes', `uv-${RUNTIMES.uv.version}`);
    const harness = await startHarness(
      {
        git: {
          command: 'uvx',
          args: [
            '--from',
            'mcp-thing==1.2.3',
            '--with',
            'helper@2.0.0',
            'mcp-thing',
          ],
        },
      },
      { [join(venv('mcp-thing@1.2.3'), 'bin', 'mcp-thing')]: echoProgram },
      {
        dir,
        platform: {
          async run(options) {
            const bin = options.env.UV_TOOL_BIN_DIR;
            if (options.args[1] === 'install' && bin !== undefined) {
              await mkdir(bin, { recursive: true });
              const spec = options.args.at(-1) as string;
              await writeFile(join(bin, spec.slice(0, spec.indexOf('=='))), '');
            }
            return { code: 0, output: '' };
          },
        },
      },
    );
    harnesses.push(harness);
    await (
      await harness.connect()
    ).callTool({
      name: 'git_echo',
      arguments: { text: 'x' },
    });

    const spawned = harness.platform.spawned[0];
    expect(spawned?.command).toBe(
      join(venv('mcp-thing@1.2.3'), 'bin', 'mcp-thing'),
    );
    expect(spawned?.args).toEqual([]);
    expect(spawned?.env.PATH).toBe(
      [
        join(venv('mcp-thing@1.2.3'), 'bin'),
        join(venv('helper@2.0.0'), 'bin'),
        uvDir,
        '/bin',
      ].join(':'),
    );
    expect(
      harness.platform.downloads.map((download) => download.sha256),
    ).toEqual([RUNTIMES.uv.archives[runtimeTarget() ?? '']?.sha256 ?? '']);
    expect(
      harness.platform.runs
        .filter((run) => run.args[1] === 'install')
        .map((run) => run.args.at(-1)),
    ).toEqual(['mcp-thing==1.2.3', 'helper==2.0.0']);
  });
});
