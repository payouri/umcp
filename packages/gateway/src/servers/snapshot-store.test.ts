import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SNAPSHOT_FORMAT, type Snapshot } from '@umcp/contracts';
import { createSnapshotStore } from './snapshot-store.ts';

const snapshot: Snapshot = {
  format: SNAPSHOT_FORMAT,
  tools: [
    {
      name: 'echo',
      description: 'Returns its text.',
      inputSchema: { type: 'object', properties: { text: { type: 'string' } } },
      annotations: { readOnlyHint: true },
    },
  ],
  instructions: 'Say hello.',
  serverVersion: { name: 'echo', version: '1.2.3' },
  protocolVersion: '2025-11-25',
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'umcp-snap-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

describe('snapshot store', () => {
  test('reads back what it wrote, tool annotations included', async () => {
    const store = createSnapshotStore(join(dir, 'nested', 'snapshots'));
    await store.write('echo', snapshot);
    expect(await store.read('echo')).toEqual(snapshot);
  });

  test('a second store on the same directory reads it: it survives a restart', async () => {
    await createSnapshotStore(dir).write('echo', snapshot);
    expect(await createSnapshotStore(dir).read('echo')).toEqual(snapshot);
  });

  test('has nothing for an entry that was never written', async () => {
    expect(await createSnapshotStore(dir).read('echo')).toBeUndefined();
  });

  test('a file in another format reads as no Snapshot', async () => {
    await writeFile(
      join(dir, 'echo.json'),
      JSON.stringify({ ...snapshot, format: SNAPSHOT_FORMAT + 1 }),
    );
    expect(await createSnapshotStore(dir).read('echo')).toBeUndefined();
  });

  test.each(['', '{not json', '[]', '{"format":1}'])(
    'a damaged file (%j) reads as no Snapshot',
    async (text) => {
      await writeFile(join(dir, 'echo.json'), text);
      expect(await createSnapshotStore(dir).read('echo')).toBeUndefined();
    },
  );

  test('leaves no temporary file behind', async () => {
    const store = createSnapshotStore(dir);
    await store.write('echo', snapshot);
    await store.write('echo', { ...snapshot, tools: [] });
    expect(await readdir(dir)).toEqual(['echo.json']);
  });

  test('says when a file was written, and nothing for an entry without one', async () => {
    const store = createSnapshotStore(dir);
    expect(await store.modifiedAt?.('echo')).toBeUndefined();
    const before = Date.now();
    await store.write('echo', snapshot);
    const at = await store.modifiedAt?.('echo');
    expect(at).toBeGreaterThanOrEqual(before - 2000);
    expect(at).toBeLessThanOrEqual(Date.now() + 2000);
  });
});
