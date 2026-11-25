import { expect, test } from 'bun:test';
import { selfLauncher } from './self.ts';

test('the compiled binary relaunches itself', () => {
  expect(selfLauncher('/opt/umcp/umcp', ['/opt/umcp/umcp', 'serve'])).toEqual({
    command: '/opt/umcp/umcp',
    args: [],
  });
});

test('bun on the sources relaunches bun on the entry script', () => {
  expect(
    selfLauncher('/home/me/.bun/bin/bun', [
      '/home/me/.bun/bin/bun',
      '/repo/src/main.ts',
      'serve',
    ]),
  ).toEqual({
    command: '/home/me/.bun/bin/bun',
    args: ['/repo/src/main.ts'],
  });
});
