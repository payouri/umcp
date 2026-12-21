import { afterEach, describe, expect, test } from 'bun:test';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import type { FakeProgram, RunOptions, RunResult } from '@umcp/platform';
import { parse } from 'jsonc-parser';
import { CHECK_INTERVAL_MS } from '../../src/launch/versions.ts';
import {
  echoProgram,
  type Harness,
  markConfig,
  startHarness,
  TOKEN,
  untilReloaded,
} from './helpers.ts';

/** The Gateway's own timer: the daily check. */
const OWN_TIMERS = 1;

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

/** What the registry says is the latest version of each package. */
const registry: Record<string, string> = {};

/** `npm view` answers from the registry, `npm install` leaves a package that declares one executable. */
async function npm(run: RunOptions): Promise<RunResult> {
  if (run.command === 'tar') return { code: 0, output: '' };
  if (run.args[0] === 'view') {
    const version = registry[run.args[1] as string];
    return version === undefined
      ? { code: 1, output: 'npm ERR! 404' }
      : { code: 0, output: `${version}\n` };
  }
  const prefix = run.args[run.args.indexOf('--prefix') + 1] as string;
  const spec = run.args.at(-1) as string;
  const dir = join(
    prefix,
    'node_modules',
    spec.slice(0, spec.lastIndexOf('@')),
  );
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'package.json'), JSON.stringify({ bin: 'cli.js' }));
  return { code: 0, output: '' };
}

const FOLLOWING = { command: 'npx', args: ['-y', 'pkg'] };
const PINNED = { command: 'npx', args: ['-y', '-p', 'other@1.0.0', 'pinned'] };

async function start(
  config: Record<string, unknown>,
  mcpServers: Record<string, unknown> = { tool: FOLLOWING },
) {
  harness = await startHarness(
    mcpServers,
    { pkg: echoProgram, pinned: echoProgram },
    { config, platform: { run: npm } },
  );
  return harness;
}

/** The reload that the write of a resolved default, during the start, set off. */
async function resolvedReload(h: Harness) {
  // The write happened before any mark could be taken: the timers to beat are
  // the Gateway's own.
  const { status } = await markConfig(h);
  await untilReloaded(h, { status, timers: OWN_TIMERS });
}

/** `start`, then the reload that the write of a resolved default set off. */
async function startResolved(
  config: Record<string, unknown>,
  mcpServers?: Record<string, unknown>,
) {
  const h = await start(config, mcpServers);
  await resolvedReload(h);
  return h;
}

/** The Config as a person would read it. */
const configText = async (h: Harness) =>
  readFile(join(h.dir, 'universal-mcp', 'config.jsonc'), 'utf8');
const defaultsOf = async (h: Harness) =>
  (parse(await configText(h)) as { defaultVersions?: unknown }).defaultVersions;

const waitFor = async (condition: () => boolean) => {
  for (let i = 0; i < 500 && !condition(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  expect(condition()).toBe(true);
};

async function api(h: Harness, method: string, path: string, body?: unknown) {
  const response = await h.gateway.fetch(
    new Request(`http://127.0.0.1:7337${path}`, {
      method,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        ...(body !== undefined && { 'content-type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    }),
  );
  return { status: response.status, body: (await response.json()) as unknown };
}

/** The check runs on real I/O after the fake clock fires it: wait for what it finds. */
const updatesAfterCheck = async (h: Harness, count: number) => {
  for (let i = 0; i < 500; i++) {
    const updates = await updatesOf(h);
    if (updates.length >= count) return updates;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return updatesOf(h);
};

const updatesOf = async (h: Harness) =>
  ((await api(h, 'GET', '/api/state')).body as { updates: unknown[] }).updates;

const installs = (h: Harness) =>
  h.platform.runs
    .filter((run) => run.args[0] === 'install')
    .map((run) => run.args.at(-1));

const exists = (path: string) =>
  stat(path).then(
    () => true,
    () => false,
  );

describe('the first resolution of latest', () => {
  test('is written into defaultVersions, and the entry is not discovered twice', async () => {
    registry.pkg = '1.0.0';
    const h = await start({});
    expect(await defaultsOf(h)).toEqual({ npm: { pkg: '1.0.0' } });
    await resolvedReload(h);
    expect(installs(h)).toEqual(['pkg@1.0.0']);
    expect(h.gateway.problems()).toEqual([]);
  });

  test('keeps the comments of the Config it writes into', async () => {
    registry.pkg = '1.0.0';
    harness = await startHarness(
      {},
      { pkg: echoProgram },
      {
        configText: `{
  // my servers
  "mcpServers": { "tool": { "command": "npx", "args": ["-y", "pkg"] } }
}`,
        platform: { run: npm },
      },
    );
    const text = await configText(harness);
    expect(text).toContain('// my servers');
    expect(text).toContain('"pkg": "1.0.0"');
  });

  test('replaces a line that is not exact: it is dropped with a Problem, and the package is resolved again', async () => {
    registry.pkg = '1.0.0';
    const h = await start({ defaultVersions: { npm: { pkg: '^1' } } });
    expect(installs(h)).toEqual(['pkg@1.0.0']);
    expect(await defaultsOf(h)).toEqual({ npm: { pkg: '1.0.0' } });
  });

  test('raises the Problem for a line that is not exact', async () => {
    registry.pkg = '1.0.0';
    const h = await start(
      { defaultVersions: { npm: { pkg: '^1' } } },
      // No entry follows it: nothing resolves the package again.
      { pinned: PINNED },
    );
    expect(
      h.gateway.problems().find((p) => p.code === 'default_versions_discarded'),
    ).toMatchObject({ severity: 'warning', carrier: { kind: 'config' } });
  });
});

describe('the check for new versions', () => {
  test('runs every day on the clock of the platform, and offers the update', async () => {
    registry.pkg = '1.0.0';
    registry.other = '2.0.0';
    const h = await startResolved({}, { tool: FOLLOWING, pinned: PINNED });
    expect(await updatesOf(h)).toEqual([]);

    registry.pkg = '1.1.0';
    const untilCheck = CHECK_INTERVAL_MS - h.platform.now();
    await h.platform.advance(untilCheck - 1);
    expect(await updatesOf(h)).toEqual([]);
    await h.platform.advance(1);
    expect(await updatesAfterCheck(h, 1)).toEqual([
      {
        registry: 'npm',
        package: 'pkg',
        current: '1.0.0',
        latest: '1.1.0',
        entries: ['tool'],
      },
    ]);

    registry.pkg = '1.2.0';
    await h.platform.advance(CHECK_INTERVAL_MS);
    for (let i = 0; i < 500; i++) {
      const [update] = (await updatesOf(h)) as Array<{ latest: string }>;
      if (update?.latest === '1.2.0') break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(await updatesOf(h)).toMatchObject([{ latest: '1.2.0' }]);
  });

  test('gives a pinned entry no proposal: a package nobody follows is not offered', async () => {
    registry.other = '2.0.0';
    const h = await start(
      { defaultVersions: { npm: { other: '1.0.0' } } },
      { pinned: PINNED },
    );
    const checked = await api(h, 'POST', '/api/versions/check');
    expect(checked.body).toEqual({ updates: [] });
  });

  test('POST /api/versions/check asks the registries now', async () => {
    registry.pkg = '1.0.0';
    const h = await startResolved({});
    registry.pkg = '1.0.1';
    const checked = await api(h, 'POST', '/api/versions/check');
    expect(checked.status).toBe(200);
    expect(checked.body).toMatchObject({
      updates: [{ package: 'pkg', current: '1.0.0', latest: '1.0.1' }],
    });
  });

  test('a registry that does not answer keeps the last answer and fails nothing', async () => {
    registry.pkg = '1.0.0';
    const h = await startResolved({});
    registry.pkg = '1.0.1';
    await api(h, 'POST', '/api/versions/check');
    delete registry.pkg;
    const checked = await api(h, 'POST', '/api/versions/check');
    expect(checked.status).toBe(200);
    expect(checked.body).toMatchObject({ updates: [{ latest: '1.0.1' }] });
  });

  test('does not offer an older version', async () => {
    registry.pkg = '1.0.0';
    const h = await startResolved({});
    registry.pkg = '0.9.0';
    expect((await api(h, 'POST', '/api/versions/check')).body).toEqual({
      updates: [],
    });
  });

  test('stops with the Gateway: no timer is left', async () => {
    registry.pkg = '1.0.0';
    const h = await start({});
    expect(h.platform.pendingTimers).toBeGreaterThan(0);
    await h.gateway.stop();
    expect(h.platform.pendingTimers).toBe(0);
  });
});

describe('accepting an update', () => {
  test('writes the default, discovers every entry that follows it again, then sweeps the old version', async () => {
    registry.pkg = '1.0.0';
    const h = await startResolved({});
    registry.pkg = '1.1.0';
    await api(h, 'POST', '/api/versions/check');
    const mark = await markConfig(h);

    const accepted = await api(h, 'POST', '/api/versions/npm/pkg', {
      version: '1.1.0',
    });
    expect(accepted).toEqual({
      status: 200,
      body: {
        registry: 'npm',
        package: 'pkg',
        version: '1.1.0',
        entries: ['tool'],
      },
    });
    expect(await defaultsOf(h)).toEqual({ npm: { pkg: '1.1.0' } });
    await untilReloaded(h, mark);

    expect(installs(h)).toEqual(['pkg@1.0.0', 'pkg@1.1.0']);
    expect(await updatesOf(h)).toEqual([]);
    const packages = join(h.dir, 'universal-mcp', 'packages');
    expect(await exists(join(packages, 'pkg@1.0.0'))).toBe(false);
    expect(await exists(join(packages, 'pkg@1.1.0'))).toBe(true);
  });

  test('keeps the old version until the instance it replaced has finished its call', async () => {
    registry.pkg = '1.0.0';
    let release = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow: FakeProgram = ({ stdin, stdout }) => {
      const server = new McpServer({ name: 'pkg', version: '1.0.0' });
      server.registerTool(
        'wait',
        { description: 'Answers once released.' },
        async () => {
          await held;
          return { content: [{ type: 'text', text: 'done' }] };
        },
      );
      return server.connect(new StdioServerTransport(stdin, stdout));
    };
    harness = await startHarness(
      { tool: FOLLOWING },
      { pkg: slow },
      { config: {}, platform: { run: npm } },
    );
    const h = harness;
    await resolvedReload(h);
    const call = (await h.connect()).callTool({
      name: 'tool_wait',
      arguments: {},
    });
    const inFlight = async () =>
      (
        (await api(h, 'GET', '/health')).body as {
          servers: Record<string, { in_flight?: number }>;
        }
      ).servers.tool?.in_flight === 1;
    for (let i = 0; i < 500 && !(await inFlight()); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(await inFlight()).toBe(true);

    const timers = h.platform.pendingTimers;
    await api(h, 'POST', '/api/versions/npm/pkg', { version: '1.1.0' });
    await waitFor(() => h.platform.pendingTimers > timers);
    await h.platform.advance(200);
    // `settled` would wait for the call: the reload has run once 1.1.0 is in.
    await waitFor(
      () =>
        installs(h).includes('pkg@1.1.0') &&
        h.logs.some((line) => line.event === 'config.reloaded'),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    const packages = join(h.dir, 'universal-mcp', 'packages');
    expect(await exists(join(packages, 'pkg@1.0.0'))).toBe(true);

    release();
    expect((await call).content).toEqual([{ type: 'text', text: 'done' }]);
    await h.gateway.settled();
    expect(await exists(join(packages, 'pkg@1.0.0'))).toBe(false);
    expect(await exists(join(packages, 'pkg@1.1.0'))).toBe(true);
  });

  test('moves a scoped package, whose slash is encoded in the path', async () => {
    registry['@s/pkg'] = '1.0.0';
    const h = await startResolved(
      {},
      { tool: { command: 'npx', args: ['-y', '@s/pkg'] } },
    );
    const mark = await markConfig(h);
    const accepted = await api(h, 'POST', '/api/versions/npm/%40s%2Fpkg', {
      version: '2.0.0',
    });
    expect(accepted.status).toBe(200);
    await untilReloaded(h, mark);
    expect(installs(h)).toEqual(['@s/pkg@1.0.0', '@s/pkg@2.0.0']);
  });

  test('refuses a version that is not exact, and a package with no default', async () => {
    registry.pkg = '1.0.0';
    const h = await startResolved({});
    const inexact = await api(h, 'POST', '/api/versions/npm/pkg', {
      version: '^2',
    });
    expect(inexact.status).toBe(422);
    const unknown = await api(h, 'POST', '/api/versions/npm/ghost', {
      version: '1.0.0',
    });
    expect(unknown.status).toBe(404);
    expect(await defaultsOf(h)).toEqual({ npm: { pkg: '1.0.0' } });
  });

  test('leaves a pinned entry alone', async () => {
    registry.pkg = '1.0.0';
    const h = await startResolved({}, { tool: FOLLOWING, pinned: PINNED });
    const mark = await markConfig(h);
    await api(h, 'POST', '/api/versions/npm/pkg', { version: '1.1.0' });
    await untilReloaded(h, mark);
    // The two entries start together, and `tool` asks npm for its version
    // first: which of the two installs comes first is up to the disk.
    const [first, second, ...accepted] = installs(h);
    expect(new Set([first, second])).toEqual(
      new Set(['other@1.0.0', 'pkg@1.0.0']),
    );
    expect(accepted).toEqual(['pkg@1.1.0']);
  });
});
