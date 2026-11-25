import { afterEach, describe, expect, test } from 'bun:test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Client, Tool } from '@modelcontextprotocol/client';
import { McpServer } from '@modelcontextprotocol/server';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import type { FakeProgram } from '@umcp/platform';
import { echoProgram, type Harness, startHarness } from './helpers.ts';

const echo = { command: 'echo-server', args: [] };
const other = { command: 'other-server', args: [] };

/** Another server, with one tool of its own: a modified entry changes what it lists. */
const otherProgram: FakeProgram = ({ stdin, stdout }) => {
  const server = new McpServer({ name: 'other', version: '1.0.0' });
  server.registerTool('ping', { description: 'Answers.' }, () => ({
    content: [{ type: 'text', text: 'pong' }],
  }));
  return server.connect(new StdioServerTransport(stdin, stdout));
};
const programs = { 'echo-server': echoProgram, 'other-server': otherProgram };

let harness: Harness | undefined;
afterEach(async () => {
  await harness?.close();
  harness = undefined;
});

const configFile = (h: Harness) => join(h.dir, 'universal-mcp', 'config.jsonc');

const waitFor = async (condition: () => boolean) => {
  for (let i = 0; i < 500 && !condition(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  expect(condition()).toBe(true);
};

/**
 * Edits the Config as a person would, then lets the Gateway see it: the real
 * watcher sees the write, and the fake clock plays the 200 ms of grouping.
 */
async function edit(h: Harness, config: Record<string, unknown>) {
  const timers = h.platform.pendingTimers;
  await writeFile(configFile(h), JSON.stringify(config));
  await waitFor(() => h.platform.pendingTimers > timers);
  await h.platform.advance(200);
  await h.gateway.settled();
}

/** A connected Session that records the tool names after each list_changed. */
async function watching(h: Harness, path?: string, options = {}) {
  const seen: string[][] = [];
  const names = (tools: Tool[]) => tools.map((tool) => tool.name).sort();
  const session: Client = await h.connect(
    {
      // 2026-07-28: the Session listens on `subscriptions/listen`.
      versionNegotiation: { mode: 'auto' },
      ...options,
      listChanged: {
        tools: {
          debounceMs: 0,
          onChanged: (error, tools) => {
            if (!error && tools) seen.push(names(tools));
          },
        },
      },
    },
    path,
  );
  return {
    session,
    seen,
    listed: async () => names((await session.listTools()).tools),
  };
}

/** The error a promise ends with, or undefined when it resolves. */
const failureOf = (promise: Promise<unknown>) =>
  promise.then(
    () => undefined,
    (error: unknown) => error as Error,
  );

const has = (names: string[], prefix: string) =>
  names.some((name) => name.startsWith(prefix));

describe('hot reload of the Config', () => {
  test('an added entry is discovered at once, and a 2026-07-28 Session hears of it on its listen stream', async () => {
    harness = await startHarness({ echo }, programs);
    const { seen, listed } = await watching(harness);
    expect(has(await listed(), 'other_')).toBe(false);

    await edit(harness, { mcpServers: { echo, other } });
    await waitFor(() => seen.some((names) => has(names, 'other_')));
    expect(await listed()).toContain('other_ping');
    // Discovered, then asleep: nothing runs until the first call.
    expect(harness.platform.running).toBe(0);
  });

  test('a modified entry is discovered again, and its old instance is drained', async () => {
    harness = await startHarness({ echo: other }, programs);
    const { session, seen, listed } = await watching(harness);
    expect(await listed()).toContain('echo_ping');
    await session.callTool({ name: 'echo_ping', arguments: {} });
    expect(harness.platform.running).toBe(1);

    await edit(harness, { mcpServers: { echo } });
    await waitFor(() => seen.some((names) => names.includes('echo_echo')));
    const names = await listed();
    expect(names).toContain('echo_echo');
    expect(names).not.toContain('echo_ping');
    // The old process is gone, the new one sleeps.
    expect(harness.platform.running).toBe(0);
  });

  test('a removed entry vanishes, and a call to its tool is unknown', async () => {
    harness = await startHarness({ echo, other }, programs);
    const { session, seen, listed } = await watching(harness);
    await session.callTool({ name: 'other_ping', arguments: {} });

    await edit(harness, { mcpServers: { echo } });
    await waitFor(() => seen.some((names) => !has(names, 'other_')));
    expect(has(await listed(), 'other_')).toBe(false);
    expect(harness.platform.running).toBe(0);
    expect(
      (await failureOf(session.callTool({ name: 'other_ping', arguments: {} })))
        ?.message,
    ).toMatch(/Unknown tool/);
    expect(
      await failureOf(
        readFile(join(harness.dir, 'universal-mcp', 'snapshots', 'other.json')),
      ),
    ).toBeDefined();
  });

  test('a disabled entry goes the way of a removed one', async () => {
    harness = await startHarness({ echo, other }, programs);
    const { seen, listed } = await watching(harness);

    await edit(harness, {
      mcpServers: { echo, other: { ...other, disabled: true } },
    });
    await waitFor(() => seen.some((names) => !has(names, 'other_')));
    expect(has(await listed(), 'other_')).toBe(false);
  });

  test('a change of Profile reaches the Sessions of that Profile only', async () => {
    harness = await startHarness({ echo, other }, programs, {
      config: { profiles: { solo: ['echo'], rest: ['other'] } },
    });
    const solo = await watching(harness, '/mcp/solo');
    const rest = await watching(harness, '/mcp/rest');
    expect(has(await solo.listed(), 'other_')).toBe(false);

    await edit(harness, {
      mcpServers: { echo, other },
      profiles: { solo: ['echo', 'other'], rest: ['other'] },
    });
    await waitFor(() => solo.seen.some((names) => has(names, 'other_')));
    expect(await solo.listed()).toContain('other_ping');
    expect(rest.seen).toEqual([]);
  });

  test('a new Profile is served, and a removed one answers 404', async () => {
    harness = await startHarness({ echo, other }, programs, {
      config: { profiles: { gone: ['echo'] } },
    });
    await edit(harness, {
      mcpServers: { echo, other },
      profiles: { fresh: ['other'] },
    });
    const fresh = await harness.connect(undefined, '/mcp/fresh');
    expect(
      has(
        (await fresh.listTools()).tools.map((t) => t.name),
        'other_',
      ),
    ).toBe(true);
    expect(
      await failureOf(harness.connect(undefined, '/mcp/gone')),
    ).toBeDefined();
  });

  test('the Profile by default changes what /mcp serves', async () => {
    harness = await startHarness({ echo, other }, programs, {
      config: { profiles: { solo: ['other'] } },
    });
    const { seen, listed } = await watching(harness);
    expect(await listed()).toContain('echo_echo');

    await edit(harness, {
      mcpServers: { echo, other },
      profiles: { solo: ['other'] },
      defaultProfile: { name: 'solo', enabled: true },
    });
    await waitFor(() => seen.length > 0);
    const fresh = await harness.connect();
    expect(
      has(
        (await fresh.listTools()).tools.map((t) => t.name),
        'echo_',
      ),
    ).toBe(false);
  });

  test('an unchanged entry does nothing: no restart, no notification', async () => {
    harness = await startHarness({ echo, other }, programs);
    const { session, seen } = await watching(harness);
    await session.callTool({ name: 'echo_echo', arguments: { text: 'a' } });
    const spawned = harness.platform.spawned.length;

    await edit(harness, {
      mcpServers: { echo, other },
      profiles: { solo: [] },
    });
    expect(harness.platform.spawned).toHaveLength(spawned);
    expect(harness.platform.running).toBe(1);
    expect(seen).toEqual([]);
  });

  test('options of the Gateway alone restart nothing and apply to the next calls', async () => {
    harness = await startHarness({ echo }, programs);
    const { session, seen } = await watching(harness);
    await session.callTool({ name: 'echo_echo', arguments: { text: 'a' } });
    const spawned = harness.platform.spawned.length;

    await edit(harness, {
      mcpServers: { echo: { ...echo, callTimeout: '90s', memoryMax: '512M' } },
    });
    expect(harness.platform.spawned).toHaveLength(spawned);
    expect(harness.platform.running).toBe(1);
    expect(seen).toEqual([]);
    const result = await session.callTool({
      name: 'echo_echo',
      arguments: { text: 'b' },
    });
    expect(result.content).toEqual([{ type: 'text', text: 'b' }]);
  });

  test('a changed idleTimeout applies to the next idle period', async () => {
    harness = await startHarness({ echo }, programs, {
      settings: { idleTimeout: '10m' },
    });
    const { session } = await watching(harness);
    await edit(harness, {
      mcpServers: { echo },
      settings: { idleTimeout: '1m' },
    });
    await session.callTool({ name: 'echo_echo', arguments: { text: 'a' } });
    expect(harness.platform.running).toBe(1);
    await harness.platform.advance(60_000);
    expect(harness.platform.running).toBe(0);
  });

  test('writes within 200 ms make one reload', async () => {
    harness = await startHarness({ echo }, programs);
    const timers = harness.platform.pendingTimers;
    await writeFile(
      configFile(harness),
      JSON.stringify({ mcpServers: { echo, other } }),
    );
    await waitFor(
      () => harness !== undefined && harness.platform.pendingTimers > timers,
    );
    await writeFile(
      configFile(harness),
      JSON.stringify({ mcpServers: { echo } }),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(harness.platform.pendingTimers).toBe(timers + 1);
    await harness.platform.advance(200);
    await harness.gateway.settled();
    expect(
      harness.logs.filter((line) => line.event === 'config.reloaded'),
    ).toHaveLength(1);
    // The last write is the one that counts: `other` never came in.
    expect(
      harness.platform.spawned.some((s) => s.command === 'other-server'),
    ).toBe(false);
  });

  test('a Config that became unreadable leaves the previous one in service', async () => {
    harness = await startHarness({ echo }, programs);
    const { session, seen, listed } = await watching(harness);
    const timers = harness.platform.pendingTimers;
    await writeFile(configFile(harness), '{ "mcpServers": ');
    await waitFor(
      () => harness !== undefined && harness.platform.pendingTimers > timers,
    );
    await harness.platform.advance(200);
    await harness.gateway.settled();

    expect(await listed()).toContain('echo_echo');
    expect(seen).toEqual([]);
    const result = await session.callTool({
      name: 'echo_echo',
      arguments: { text: 'still' },
    });
    expect(result.content).toEqual([{ type: 'text', text: 'still' }]);
    const health = await harness.gateway.fetch(
      new Request('http://127.0.0.1:7337/health', {
        headers: { Authorization: 'Bearer test-token' },
      }),
    );
    expect(await health.json()).toMatchObject({ config: { state: 'error' } });

    await edit(harness, { mcpServers: { echo, other } });
    await waitFor(() => seen.some((names) => has(names, 'other_')));
  });
});
