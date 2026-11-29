import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cgroupMemoryOfPid } from './container.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'umcp-container-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const options = () => ({ root: join(dir, 'cg'), procRoot: join(dir, 'proc') });

function container(pid: number, cgroup: string, current?: string) {
  mkdirSync(join(dir, 'proc', String(pid)), { recursive: true });
  writeFileSync(join(dir, 'proc', String(pid), 'cgroup'), `0::${cgroup}\n`);
  if (current !== undefined) {
    mkdirSync(join(dir, 'cg', cgroup), { recursive: true });
    writeFileSync(join(dir, 'cg', cgroup, 'memory.current'), current);
  }
}

test('reads memory.current of the cgroup the container process is in', async () => {
  container(42, '/system.slice/docker-abc.scope', '1048576\n');
  expect(await cgroupMemoryOfPid(42, options())).toBe(1048576);
});

test('works for the cgroupfs driver layout too', async () => {
  container(43, '/docker/abc', '2048\n');
  expect(await cgroupMemoryOfPid(43, options())).toBe(2048);
});

test('is undefined for a process that is gone, a root cgroup or an unreadable file', async () => {
  expect(await cgroupMemoryOfPid(99, options())).toBeUndefined();
  container(44, '/');
  expect(await cgroupMemoryOfPid(44, options())).toBeUndefined();
  container(45, '/docker/none');
  expect(await cgroupMemoryOfPid(45, options())).toBeUndefined();
});
