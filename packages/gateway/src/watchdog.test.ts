import { expect, test } from 'bun:test';
import { createFakePlatform } from '@umcp/platform';
import { startWatchdog } from './watchdog.ts';

test('sends a beat at once, then every half of WatchdogSec', async () => {
  const platform = createFakePlatform({}, { watchdogIntervalMs: 10_000 });
  const beat = startWatchdog(platform);
  expect(platform.watchdogPings).toBe(1);
  await platform.advance(4_999);
  expect(platform.watchdogPings).toBe(1);
  await platform.advance(1);
  expect(platform.watchdogPings).toBe(2);
  await platform.advance(10_000);
  expect(platform.watchdogPings).toBe(4);
  beat?.stop();
  await platform.advance(20_000);
  expect(platform.watchdogPings).toBe(4);
  expect(platform.pendingTimers).toBe(0);
});

test('sends nothing and arms nothing outside a watchdog', async () => {
  const platform = createFakePlatform();
  expect(startWatchdog(platform)).toBeUndefined();
  await platform.advance(60_000);
  expect(platform.watchdogPings).toBe(0);
  expect(platform.pendingTimers).toBe(0);
});

test('reports the first failed beat of a streak, not every one', async () => {
  const base = createFakePlatform({}, { watchdogIntervalMs: 10_000 });
  let failNext = true;
  const platform = {
    setTimer: base.setTimer.bind(base),
    watchdog: {
      intervalMs: 10_000,
      notify: () =>
        failNext
          ? Promise.reject(new Error('no systemd-notify'))
          : Promise.resolve(),
    },
  };
  const failures: string[] = [];
  const beat = startWatchdog(platform, (error) => failures.push(String(error)));
  await base.advance(10_000);
  expect(failures).toHaveLength(1);
  failNext = false;
  await base.advance(5_000);
  failNext = true;
  await base.advance(5_000);
  expect(failures).toHaveLength(2);
  beat?.stop();
});
