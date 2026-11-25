import { describe, expect, test } from 'bun:test';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { SNAPSHOT_FORMAT, type Snapshot } from '@umcp/contracts';
import { createFakePlatform, type FakeProgram } from '@umcp/platform';
import type { ServerSpec } from '../../src/config/parse.ts';
import { createLogger } from '../../src/log/logger.ts';
import { createMasker } from '../../src/log/masker.ts';
import { createAggregatedServer } from '../../src/servers/aggregated-server.ts';
import type { SnapshotStore } from '../../src/servers/snapshot-store.ts';
import { createEchoServer } from '../fixtures/echo-server.ts';
import { echoProgram } from './helpers.ts';

const MINUTE = 60_000;

const spec = (overrides: Partial<ServerSpec> = {}): ServerSpec => ({
  name: 'echo',
  command: 'echo-server',
  args: [],
  env: {},
  startupTimeoutMs: 5000,
  callTimeoutMs: 60_000,
  idleTimeoutMs: 10 * MINUTE,
  ...overrides,
});

function memoryStore(initial?: Snapshot) {
  const files = new Map<string, Snapshot>();
  if (initial) files.set('echo', initial);
  const writes: Snapshot[] = [];
  const store: SnapshotStore = {
    read: (name) => Promise.resolve(files.get(name)),
    write: (name, snapshot) => {
      files.set(name, snapshot);
      writes.push(snapshot);
      return Promise.resolve();
    },
    remove: (name) => {
      files.delete(name);
      return Promise.resolve();
    },
  };
  return { store, files, writes };
}

async function setup(
  options: {
    programs?: Record<string, FakeProgram>;
    spec?: Partial<ServerSpec>;
    snapshot?: Snapshot;
  } = {},
) {
  const platform = createFakePlatform(
    options.programs ?? { 'echo-server': echoProgram },
  );
  const lines: string[] = [];
  const log = createLogger({ write: (l) => lines.push(l), level: 'debug' });
  const memory = memoryStore(options.snapshot);
  let changes = 0;
  const server = await createAggregatedServer({
    spec: spec(options.spec),
    platform,
    log,
    masker: createMasker(),
    env: {},
    store: memory.store,
    onChange: () => {
      changes += 1;
    },
  });
  return {
    server,
    platform,
    lines,
    ...memory,
    get changes() {
      return changes;
    },
  };
}

const echo = (text: string) => ({ tool: 'echo', args: { text } });

describe('lazy-load', () => {
  test('the server starts at the first call, not before', async () => {
    const t = await setup();
    expect(t.platform.spawned).toHaveLength(0);
    await t.server.call('echo', { text: 'x' });
    expect(t.platform.spawned).toHaveLength(1);
    expect(t.server.running).toBe(true);
    await t.server.stop();
  });

  test('stops after idleTimeout without a call, and not a millisecond before', async () => {
    const t = await setup();
    await t.server.call('echo', { text: 'x' });
    await t.platform.advance(10 * MINUTE - 1);
    expect(t.server.running).toBe(true);
    await t.platform.advance(1);
    await Promise.resolve();
    expect(t.server.running).toBe(false);
    expect(t.platform.running).toBe(0);
  });

  test('the delay runs from the end of the last call', async () => {
    const t = await setup();
    await t.server.call('echo', { text: 'x' });
    await t.platform.advance(9 * MINUTE);
    await t.server.call('echo', { text: 'y' });
    await t.platform.advance(9 * MINUTE);
    expect(t.server.running).toBe(true);
    await t.platform.advance(1 * MINUTE);
    expect(t.server.running).toBe(false);
  });

  test('a call that is still running keeps the server up past the delay', async () => {
    const t = await setup({ spec: { callTimeoutMs: 120 * MINUTE } });
    await t.server.call('echo', { text: 'x' });
    const controller = new AbortController();
    const slow = t.server
      .call('hang', {}, { signal: controller.signal })
      .catch(() => undefined);
    await t.platform.advance(60 * MINUTE);
    expect(t.server.running).toBe(true);
    controller.abort();
    await slow;
    // The delay restarts at the end of that call: its timer, and the ping's.
    expect(t.platform.pendingTimers).toBe(2);
    await t.platform.advance(10 * MINUTE);
    expect(t.server.running).toBe(false);
  });

  test('"never" keeps the server running', async () => {
    const t = await setup({ spec: { idleTimeoutMs: 'never' } });
    await t.server.call('echo', { text: 'x' });
    // No idle timer: only the ping of the supervisor is pending.
    expect(t.platform.pendingTimers).toBe(1);
    await t.platform.advance(100 * MINUTE);
    expect(t.server.running).toBe(true);
    await t.server.stop();
  });

  test('a sleeping server starts again at the next call', async () => {
    const t = await setup();
    await t.server.call('echo', { text: 'x' });
    await t.platform.advance(10 * MINUTE);
    await Promise.resolve();
    const result = await t.server.call(echo('again').tool, echo('again').args);
    expect(result.content).toEqual([{ type: 'text', text: 'again' }]);
    expect(t.platform.spawned).toHaveLength(2);
    await t.server.stop();
  });

  test('Discovery does not arm the idle delay, and puts the server to sleep', async () => {
    const t = await setup();
    await t.server.discover();
    expect(t.platform.pendingTimers).toBe(0);
    expect(t.platform.running).toBe(0);
    expect(t.server.running).toBe(false);
  });

  test('Discovery that ends while a call uses the server leaves it running', async () => {
    const t = await setup();
    const [, result] = await Promise.all([
      t.server.discover(),
      t.server.call('echo', { text: 'x' }),
    ]);
    expect(result.content).toEqual([{ type: 'text', text: 'x' }]);
    expect(t.platform.spawned).toHaveLength(1);
    expect(t.server.running).toBe(true);
    await t.server.stop();
  });

  test('a Discovery on a running server neither re-arms the delay nor stops it', async () => {
    const t = await setup();
    await t.server.call('echo', { text: 'x' });
    await t.platform.advance(9 * MINUTE);
    await t.server.discover();
    expect(t.server.running).toBe(true);
    await t.platform.advance(1 * MINUTE);
    expect(t.server.running).toBe(false);
  });

  test('going back to rest frees the process, and a stop while asleep is harmless', async () => {
    const t = await setup();
    await t.server.call('echo', { text: 'x' });
    await t.platform.advance(10 * MINUTE);
    await Promise.resolve();
    expect(t.platform.running).toBe(0);
    await t.server.stop();
    expect(t.platform.pendingTimers).toBe(0);
  });
});

describe('Snapshot and Discovery', () => {
  test('a server with no Snapshot is discovered: written, announced, asleep', async () => {
    const t = await setup();
    expect(t.server.hasSnapshot).toBe(false);
    expect(t.server.tools).toEqual([]);
    await t.server.discover();
    expect(t.server.tools.map((tool) => tool.name)).toContain('echo');
    expect(t.writes).toHaveLength(1);
    expect(t.changes).toBe(1);
    expect(t.files.get('echo')).toMatchObject({
      format: SNAPSHOT_FORMAT,
      serverVersion: { name: 'echo', version: '1.0.0' },
    });
    expect(t.files.get('echo')?.protocolVersion).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect(t.server.running).toBe(false);
  });

  test('the Snapshot answers without launching anything', async () => {
    const first = await setup();
    await first.server.discover();
    const saved = first.files.get('echo');
    const t = await setup({ snapshot: saved });
    expect(t.server.hasSnapshot).toBe(true);
    expect(t.server.tools.length).toBeGreaterThan(0);
    expect(t.platform.spawned).toHaveLength(0);
  });

  test('a start refreshes the Snapshot, and tells when it changed', async () => {
    let launches = 0;
    const t = await setup({
      programs: {
        'echo-server': async ({ stdin, stdout, exit }) => {
          launches += 1;
          const server = createEchoServer(() => exit(3));
          if (launches > 1) {
            server.registerTool('second_start', {}, () => ({ content: [] }));
          }
          await server.connect(new StdioServerTransport(stdin, stdout));
        },
      },
    });
    await t.server.discover();
    expect(t.changes).toBe(1);
    expect(t.server.tools.map((tool) => tool.name)).not.toContain(
      'second_start',
    );

    await t.server.call('echo', { text: 'x' });
    expect(t.server.tools.map((tool) => tool.name)).toContain('second_start');
    expect(t.changes).toBe(2);
    await t.server.stop();
  });

  test('a start that finds the same tools writes nothing and announces nothing', async () => {
    const t = await setup();
    await t.server.discover();
    await t.server.call('echo', { text: 'x' });
    expect(t.writes).toHaveLength(1);
    expect(t.changes).toBe(1);
    await t.server.stop();
  });

  test('a tools/list_changed from the server refreshes the Snapshot', async () => {
    let live: ReturnType<typeof createEchoServer> | undefined;
    const t = await setup({
      programs: {
        'echo-server': async ({ stdin, stdout, exit }) => {
          live = createEchoServer(() => exit(3));
          await live.connect(new StdioServerTransport(stdin, stdout));
        },
      },
    });
    await t.server.call('echo', { text: 'x' });
    const before = t.changes;

    live?.registerTool('late', { description: 'Added at run time.' }, () => ({
      content: [],
    }));
    for (let i = 0; i < 100 && t.changes === before; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(t.server.tools.map((tool) => tool.name)).toContain('late');
    expect(t.files.get('echo')?.tools.map((tool) => tool.name)).toContain(
      'late',
    );
    expect(t.changes).toBe(before + 1);
    await t.server.stop();
  });

  test('a failed Discovery exposes no tool and keeps the cause', async () => {
    const t = await setup({ spec: { command: 'no-such-binary' } });
    await t.server.discover();
    expect(t.server.tools).toEqual([]);
    expect(t.server.hasSnapshot).toBe(false);
    expect(t.server.discoveryError).toMatch(/no-such-binary/);
    expect(t.writes).toHaveLength(0);
    expect(t.lines.join('')).toContain('discovery.failed');
  });

  test('the next successful start clears the cause of a failed Discovery', async () => {
    let healthy = false;
    const t = await setup({
      programs: {
        'echo-server': (io) => {
          if (!healthy) {
            io.exit(1);
            return;
          }
          return echoProgram(io);
        },
      },
    });
    await t.server.discover();
    expect(t.server.discoveryError).toBeDefined();
    healthy = true;
    await t.server.discover();
    expect(t.server.discoveryError).toBeUndefined();
    expect(t.server.tools.length).toBeGreaterThan(0);
  });

  test('a call to a server that cannot start fails with a server_failed error', async () => {
    const t = await setup({ spec: { command: 'no-such-binary' } });
    const error = await t.server.call('echo', {}).then(
      () => undefined,
      (caught: unknown) => caught as Error & { errorCode?: string },
    );
    expect(error?.errorCode).toBe('server_failed');
    expect(error?.message).toContain('echo');
  });
});
