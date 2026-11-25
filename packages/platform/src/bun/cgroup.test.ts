import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServerCgroup, detectCgroupParent } from './cgroup.ts';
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
