import { describe, expect, test } from 'bun:test';
import { createFakePlatform } from './index.ts';

const env = {};
const program = { srv: () => {} };

describe('fake isolation and memory', () => {
  test('the mode is the one asked for, process-group by default', () => {
    expect(createFakePlatform().isolation).toBe('process-group');
    expect(createFakePlatform({}, { isolation: 'cgroup' }).isolation).toBe(
      'cgroup',
    );
  });

  test('memory is only measurable in cgroup mode, for a server with a group', async () => {
    const cgroup = createFakePlatform(
      { srv: (io) => io.setMemory(7) },
      { isolation: 'cgroup' },
    );
    const inGroup = cgroup.spawn({
      command: 'srv',
      args: [],
      env,
      group: { name: 'a' },
    });
    expect(await inGroup.memoryBytes()).toBe(7);
    expect(
      await cgroup.spawn({ command: 'srv', args: [], env }).memoryBytes(),
    ).toBeUndefined();
    inGroup.kill('SIGKILL');
    expect(await inGroup.memoryBytes()).toBeUndefined();

    const processGroup = createFakePlatform({ srv: (io) => io.setMemory(7) });
    const child = processGroup.spawn({
      command: 'srv',
      args: [],
      env,
      group: { name: 'a' },
    });
    expect(await child.memoryBytes()).toBeUndefined();
  });

  test('closing stdin ends a server that reads it, and records the step', async () => {
    const platform = createFakePlatform(program);
    const child = platform.spawn({ command: 'srv', args: [], env });
    child.closeStdin();
    expect(await child.exited).toEqual({ code: 0, signal: null });
    expect(platform.stops).toEqual([['stdin']]);
  });
});
