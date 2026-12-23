import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createServerCgroup,
  detectCgroupParent,
  limitLeafMemory,
} from './cgroup.ts';
import { createBunPlatform } from './index.ts';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'umcp-cgroup-'));
  mkdirSync(join(root, 'tree/umcp.service/gateway'), { recursive: true });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const selfFile = (path: string) => {
  const file = join(root, 'self');
  writeFileSync(file, `0::${path}\n`);
  return file;
};

describe('detecting the delegation', () => {
  const treeRoot = () => join(root, 'tree');

  test('the gateway leaf of a delegated unit gives its parent', () => {
    const detected = detectCgroupParent({
      root: treeRoot(),
      selfFile: selfFile('/umcp.service/gateway'),
    });
    expect(detected).toBe(join(root, 'tree/umcp.service'));
    expect(
      createBunPlatform({
        cgroup: {
          root: treeRoot(),
          selfFile: selfFile('/umcp.service/gateway'),
        },
      }).isolation,
    ).toBe('cgroup');
  });

  test('any other leaf falls back to the process group', () => {
    const options = {
      root: treeRoot(),
      selfFile: selfFile('/umcp.service/app-1.scope'),
    };
    expect(detectCgroupParent(options)).toBeUndefined();
    expect(createBunPlatform({ cgroup: options }).isolation).toBe(
      'process-group',
    );
  });

  test('a parent that refuses a new child falls back too', () => {
    expect(
      detectCgroupParent({
        root: treeRoot(),
        selfFile: selfFile('/missing.service/gateway'),
      }),
    ).toBeUndefined();
  });

  test('no cgroup file at all is no delegation', () => {
    expect(
      detectCgroupParent({
        root: treeRoot(),
        selfFile: join(root, 'absent'),
      }),
    ).toBeUndefined();
  });
});

describe('a server cgroup', () => {
  const parent = () => join(root, 'tree/umcp.service');

  test('is srv-<name>, a sibling of the gateway leaf, with its ceiling', () => {
    const group = createServerCgroup(parent(), 'mongo', 512 * 1024 * 1024);
    expect(group.dir).toBe(join(parent(), 'srv-mongo'));
    expect(readFileSync(join(group.dir, 'memory.max'), 'utf8')).toBe(
      `${512 * 1024 * 1024}`,
    );
    expect(readFileSync(join(group.dir, 'memory.oom.group'), 'utf8')).toBe('1');
    expect(readFileSync(join(group.dir, 'memory.swap.max'), 'utf8')).toBe('0');
    expect(existsSync(join(parent(), 'gateway'))).toBe(true);
  });

  test('a name still held by a draining instance gets a dotted suffix', () => {
    const first = createServerCgroup(parent(), 'mongo', undefined);
    const second = createServerCgroup(parent(), 'mongo', undefined);
    expect(first.dir).toBe(join(parent(), 'srv-mongo'));
    expect(second.dir).toBe(join(parent(), 'srv-mongo.2'));
  });

  test('release removes an empty cgroup, and memory is unreadable without a controller', async () => {
    const group = createServerCgroup(parent(), 'fs', undefined);
    expect(await group.memoryBytes()).toBeUndefined();
    await group.release();
    expect(existsSync(group.dir)).toBe(false);
    // Idempotent.
    await group.release();
  });

  test('memory.current is read in bytes', async () => {
    const group = createServerCgroup(parent(), 'fs', undefined);
    writeFileSync(join(group.dir, 'memory.current'), '4096\n');
    expect(await group.memoryBytes()).toBe(4096);
  });
});

describe('the memory ceiling of the gateway leaf', () => {
  const treeRoot = () => join(root, 'tree');
  const leaf = () => join(root, 'tree/umcp.service/gateway');
  const delegated = () => ({
    root: treeRoot(),
    selfFile: selfFile('/umcp.service/gateway'),
  });

  test('is written to the memory.max of the leaf, with no swap', async () => {
    writeFileSync(join(leaf(), 'memory.swap.max'), 'max\n');
    await limitLeafMemory(join(root, 'tree/umcp.service'), 1024 ** 3);
    expect(readFileSync(join(leaf(), 'memory.max'), 'utf8')).toBe('1073741824');
    expect(readFileSync(join(leaf(), 'memory.swap.max'), 'utf8')).toBe('0');
  });

  test('a kernel without swap accounting only gets memory.max', async () => {
    await limitLeafMemory(join(root, 'tree/umcp.service'), 4096);
    expect(readFileSync(join(leaf(), 'memory.max'), 'utf8')).toBe('4096');
    // No file is created where the kernel shows none.
    expect(existsSync(join(leaf(), 'memory.swap.max'))).toBe(false);
  });

  test('a memory.swap.max that refuses the write rejects', async () => {
    // EISDIR stands in for EACCES or EROFS: it fails even under root.
    mkdirSync(join(leaf(), 'memory.swap.max'));
    const error = await limitLeafMemory(join(root, 'tree/umcp.service'), 4096)
      .then(() => undefined)
      .catch((e: unknown) => e);
    expect((error as NodeJS.ErrnoException).code).toBe('EISDIR');
  });

  test('the cgroup platform writes it, and leaves the server sub-cgroups alone', async () => {
    await createBunPlatform({ cgroup: delegated() }).limitGatewayMemory(4096);
    expect(readFileSync(join(leaf(), 'memory.max'), 'utf8')).toBe('4096');
    expect(
      readdirSync(join(root, 'tree/umcp.service')).filter((name) =>
        name.startsWith('srv-'),
      ),
    ).toEqual([]);
  });

  test('the process-group platform writes nothing', async () => {
    const platform = createBunPlatform({
      cgroup: {
        root: treeRoot(),
        selfFile: selfFile('/umcp.service/app-1.scope'),
      },
    });
    await platform.limitGatewayMemory(4096);
    expect(existsSync(join(leaf(), 'memory.max'))).toBe(false);
  });

  test('the memory used is memory.current without the inactive file cache', async () => {
    writeFileSync(join(leaf(), 'memory.current'), '130000\n');
    writeFileSync(
      join(leaf(), 'memory.stat'),
      'anon 80000\nactive_file 4000\ninactive_file 46000\n',
    );
    const platform = createBunPlatform({ cgroup: delegated() });
    expect(await platform.gatewayUsedMemoryBytes()).toBe(84000);
  });

  test('the memory used is unknown when the leaf cannot be read', async () => {
    const platform = createBunPlatform({ cgroup: delegated() });
    expect(await platform.gatewayUsedMemoryBytes()).toBeUndefined();
  });

  test('a write that fails rejects', async () => {
    const platform = createBunPlatform({ cgroup: delegated() });
    rmSync(leaf(), { recursive: true });
    const error = await platform
      .limitGatewayMemory(4096)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
  });
});
