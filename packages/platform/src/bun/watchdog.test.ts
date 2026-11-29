import { expect, test } from 'bun:test';
import { createWatchdog } from './watchdog.ts';

const socket = '/run/user/1000/systemd/notify';

test('the interval is WATCHDOG_USEC in milliseconds', () => {
  expect(
    createWatchdog({ NOTIFY_SOCKET: socket, WATCHDOG_USEC: '30000000' })
      .intervalMs,
  ).toBe(30_000);
});

test('there is no watchdog without both variables, or with a bad value', () => {
  expect(createWatchdog({}).intervalMs).toBeUndefined();
  expect(
    createWatchdog({ WATCHDOG_USEC: '1000000' }).intervalMs,
  ).toBeUndefined();
  expect(createWatchdog({ NOTIFY_SOCKET: socket }).intervalMs).toBeUndefined();
  for (const usec of ['', '0', '-5', 'abc']) {
    expect(
      createWatchdog({ NOTIFY_SOCKET: socket, WATCHDOG_USEC: usec }).intervalMs,
    ).toBeUndefined();
  }
});

test('a watchdog meant for another process is ignored', () => {
  const env = { NOTIFY_SOCKET: socket, WATCHDOG_USEC: '1000000' };
  expect(
    createWatchdog({ ...env, WATCHDOG_PID: String(process.pid + 1) })
      .intervalMs,
  ).toBeUndefined();
  expect(
    createWatchdog({ ...env, WATCHDOG_PID: String(process.pid) }).intervalMs,
  ).toBe(1000);
});

test('notify resolves when there is nothing to notify', async () => {
  await createWatchdog({}).notify();
});

test('notify rejects when systemd-notify cannot run', async () => {
  const watchdog = createWatchdog({
    NOTIFY_SOCKET: socket,
    WATCHDOG_USEC: '1000000',
    PATH: '/nonexistent',
  });
  const error = await watchdog.notify().catch((e: unknown) => e);
  expect(String(error)).toContain('systemd-notify failed');
});
