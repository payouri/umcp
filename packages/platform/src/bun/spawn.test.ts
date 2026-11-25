import { describe, expect, test } from 'bun:test';
import { createBunPlatform } from './index.ts';

const platform = createBunPlatform();
const env = { PATH: process.env.PATH ?? '' };

async function readAll(stream: ReadableStream<Uint8Array>): Promise<string> {
  return new Response(stream).text();
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('spawn', () => {
  test('pipes stdin to stdout and reports the exit', async () => {
    const child = platform.spawn({ command: 'cat', args: [], env });
    await child.write('hello\n');
    await child.write('world\n');
    const reader = child.stdout.getReader();
    let seen = '';
    while (!seen.includes('world\n')) {
      const { value } = await reader.read();
      seen += new TextDecoder().decode(value);
    }
    expect(seen).toBe('hello\nworld\n');
    child.kill('SIGTERM');
    expect(await child.exited).toEqual({ code: null, signal: 'SIGTERM' });
  });

  test('reports a normal exit code', async () => {
    const child = platform.spawn({
      command: 'sh',
      args: ['-c', 'exit 3'],
      env,
    });
    expect(await child.exited).toEqual({ code: 3, signal: null });
  });

  test('a write to a child that is gone is dropped, never a broken-pipe error', async () => {
    const child = platform.spawn({ command: 'true', args: [], env });
    await child.exited;
    expect(await child.write('late\n')).toBeUndefined();
  });

  test('a write that races the exit does not reject either', async () => {
    const child = platform.spawn({ command: 'true', args: [], env });
    const writes = Array.from({ length: 50 }, () =>
      child.write('x'.repeat(65536)),
    );
    expect(await Promise.all(writes)).toHaveLength(50);
    await child.exited;
  });

  test('the child gets only the env it is given', async () => {
    const child = platform.spawn({
      command: 'sh',
      args: ['-c', 'echo "$ONLY|$HOME"'],
      env: { ...env, ONLY: 'yes' },
    });
    expect((await readAll(child.stdout)).trim()).toBe('yes|');
  });

  test('kill reaches the whole process group, wrappers included', async () => {
    const child = platform.spawn({
      command: 'sh',
      args: ['-c', 'sleep 30 & echo $!; wait'],
      env,
    });
    const reader = child.stdout.getReader();
    const first = await reader.read();
    const grandchild = Number(new TextDecoder().decode(first.value).trim());
    expect(alive(grandchild)).toBe(true);

    child.kill('SIGTERM');
    await child.exited;
    for (let i = 0; i < 50 && alive(grandchild); i++) {
      await Bun.sleep(20);
    }
    expect(alive(grandchild)).toBe(false);
  });

  test('a missing command throws, as the OS says', () => {
    expect(() =>
      platform.spawn({ command: 'umcp-no-such-binary', args: [], env }),
    ).toThrow();
  });

  test('closing stdin lets a reader of stdin leave on its own', async () => {
    const child = platform.spawn({ command: 'cat', args: [], env });
    child.closeStdin();
    expect(await child.exited).toEqual({ code: 0, signal: null });
  });

  test('release waits for the whole group, not only the child', async () => {
    const child = platform.spawn({
      command: 'sh',
      args: ['-c', 'sleep 30 & echo $!; exit 0'],
      env,
    });
    const reader = child.stdout.getReader();
    const first = await reader.read();
    const grandchild = Number(new TextDecoder().decode(first.value).trim());
    await child.exited;
    expect(alive(grandchild)).toBe(true);
    child.kill('SIGKILL');
    await child.release();
    expect(alive(grandchild)).toBe(false);
  });

  test('a process group has no memory to report', async () => {
    const child = platform.spawn({
      command: 'cat',
      args: [],
      env,
      group: { name: 'x', memoryMaxBytes: 1 << 20 },
    });
    expect(await child.memoryBytes()).toBeUndefined();
    child.kill('SIGKILL');
    await child.release();
  });

  test('the platform reads its own PSS', async () => {
    expect(await platform.gatewayPssBytes()).toBeGreaterThan(0);
  });
});
