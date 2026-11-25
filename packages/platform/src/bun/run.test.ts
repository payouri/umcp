import { expect, test } from 'bun:test';
import { createBunPlatform } from './index.ts';

const platform = createBunPlatform();

test('reports the exit code and both streams', async () => {
  const result = await platform.run({
    command: 'sh',
    args: ['-c', 'echo out; echo err >&2; exit 3'],
    env: {},
  });
  expect(result.code).toBe(3);
  expect(result.output).toBe('out\nerr\n');
});

test('hands the child only the environment it is given', async () => {
  const result = await platform.run({
    command: '/bin/sh',
    args: ['-c', 'echo "$ONLY:$HOME:"'],
    env: { ONLY: 'yes' },
  });
  expect(result).toEqual({ code: 0, output: 'yes::\n' });
});

test('does not reject for a command that cannot start', async () => {
  const result = await platform.run({
    command: '/nonexistent/umcp-test-command',
    args: [],
    env: {},
  });
  expect(result.code).toBeNull();
  expect(result.output).not.toBe('');
});
