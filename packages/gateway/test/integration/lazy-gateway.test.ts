import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SNAPSHOT_FORMAT, SnapshotSchema } from '@umcp/contracts';
import { type Harness, startHarness } from './helpers.ts';

const echo = { command: 'echo-server', args: [] };
const snapshotFile = (dir: string) =>
  join(dir, 'universal-mcp', 'snapshots', 'echo.json');

let harness: Harness | undefined;
const dirs: string[] = [];
afterEach(async () => {
  await harness?.close();
  harness = undefined;
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true });
});

async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'umcp-lazy-'));
  dirs.push(dir);
  return dir;
}

describe('the Gateway with lazy servers', () => {
  test('start answers before the Discovery ends, and tools/list launches nothing', async () => {
    harness = await startHarness({ echo }, undefined, { settle: false });
    const session = await harness.connect();
    expect((await session.listTools()).tools).toEqual([]);

    await harness.gateway.settled();
    harness.platform.spawned.length = 0;
    const { tools } = await session.listTools();
    expect(tools.map((tool) => tool.name)).toContain('echo_echo');
    await session.listTools();
    expect(harness.platform.spawned).toHaveLength(0);
    expect(harness.platform.running).toBe(0);
  });

  test('the Discovery installs the Snapshot under XDG_STATE_HOME and the server sleeps', async () => {
    harness = await startHarness({ echo });
    expect(harness.platform.spawned).toHaveLength(1);
    expect(harness.platform.running).toBe(0);
    const saved: unknown = JSON.parse(
      await readFile(snapshotFile(harness.dir), 'utf8'),
    );
    expect(saved).toMatchObject({
      format: SNAPSHOT_FORMAT,
      serverVersion: { name: 'echo' },
    });
  });

  test('the Snapshot survives a restart: no Discovery, the tools are there', async () => {
    const dir = await tempDir();
    const first = await startHarness({ echo }, undefined, { dir });
    await first.close();

    harness = await startHarness({ echo }, undefined, { dir });
    expect(harness.platform.spawned).toHaveLength(0);
    const session = await harness.connect();
    const { tools } = await session.listTools();
    expect(tools.map((tool) => tool.name)).toContain('echo_echo');
    expect(harness.platform.spawned).toHaveLength(0);

    const result = await session.callTool({
      name: 'echo_echo',
      arguments: { text: 'after restart' },
    });
    expect(result.content).toEqual([{ type: 'text', text: 'after restart' }]);
    expect(harness.platform.spawned).toHaveLength(1);
  });

  test('a change of Snapshot format invalidates it, and the server is discovered again', async () => {
    const dir = await tempDir();
    const first = await startHarness({ echo }, undefined, { dir });
    await first.close();
    const file = snapshotFile(dir);
    const old = SnapshotSchema.parse(JSON.parse(await readFile(file, 'utf8')));
    await writeFile(file, JSON.stringify({ ...old, format: 0 }));

    harness = await startHarness({ echo }, undefined, { dir });
    expect(harness.platform.spawned).toHaveLength(1);
    const rewritten: unknown = JSON.parse(await readFile(file, 'utf8'));
    expect(rewritten).toMatchObject({ format: SNAPSHOT_FORMAT });
  });

  test('a server idles out after the delay of the Config and wakes at the next call', async () => {
    harness = await startHarness({ echo }, undefined, {
      settings: { idleTimeout: '1m' },
    });
    const session = await harness.connect();
    await session.callTool({ name: 'echo_echo', arguments: { text: 'a' } });
    expect(harness.platform.running).toBe(1);

    await harness.platform.advance(60_000);
    await Promise.resolve();
    expect(harness.platform.running).toBe(0);
    // The tools are still listed, from the Snapshot.
    expect((await session.listTools()).tools.length).toBeGreaterThan(0);
    expect(harness.platform.running).toBe(0);

    await session.callTool({ name: 'echo_echo', arguments: { text: 'b' } });
    expect(harness.platform.running).toBe(1);
  });

  test('a failed Discovery exposes no tool for that server only', async () => {
    harness = await startHarness({
      echo,
      broken: { command: 'no-such-binary' },
    });
    const session = await harness.connect();
    const { tools } = await session.listTools();
    expect(tools.length).toBeGreaterThan(0);
    expect(tools.some((tool) => tool.name.startsWith('broken_'))).toBe(false);
    expect(
      await readFile(
        join(harness.dir, 'universal-mcp', 'snapshots', 'broken.json'),
        'utf8',
      ).catch(() => 'none'),
    ).toBe('none');
  });

  test('stopping the Gateway while a server sleeps or runs leaves no timer or process', async () => {
    harness = await startHarness({ echo });
    const session = await harness.connect();
    await session.callTool({ name: 'echo_echo', arguments: { text: 'a' } });
    await harness.gateway.stop();
    expect(harness.platform.running).toBe(0);
    expect(harness.platform.pendingTimers).toBe(0);
  });
});
