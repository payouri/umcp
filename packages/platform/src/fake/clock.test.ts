import { describe, expect, test } from 'bun:test';
import { createFakePlatform } from './index.ts';

describe('fake clock', () => {
  test('time stands still until it is advanced', async () => {
    const platform = createFakePlatform();
    const fired: number[] = [];
    platform.setTimer(() => fired.push(platform.now()), 100);
    expect(platform.now()).toBe(0);
    await Bun.sleep(20);
    expect(fired).toEqual([]);
    await platform.advance(99);
    expect(fired).toEqual([]);
    await platform.advance(1);
    expect(fired).toEqual([100]);
    expect(platform.now()).toBe(100);
  });

  test('timers fire in order, each at its own time', async () => {
    const platform = createFakePlatform();
    const fired: string[] = [];
    platform.setTimer(() => fired.push(`b@${platform.now()}`), 200);
    platform.setTimer(() => fired.push(`a@${platform.now()}`), 50);
    await platform.advance(1000);
    expect(fired).toEqual(['a@50', 'b@200']);
    expect(platform.now()).toBe(1000);
  });

  test('a timer armed by a firing timer fires inside the same window', async () => {
    const platform = createFakePlatform();
    const fired: number[] = [];
    const beat = () => {
      fired.push(platform.now());
      platform.setTimer(beat, 60);
    };
    platform.setTimer(beat, 60);
    await platform.advance(200);
    expect(fired).toEqual([60, 120, 180]);
    expect(platform.pendingTimers).toBe(1);
  });

  test('a cancelled timer never fires', async () => {
    const platform = createFakePlatform();
    let fired = false;
    const timer = platform.setTimer(() => {
      fired = true;
    }, 10);
    timer.cancel();
    await platform.advance(100);
    expect(fired).toBe(false);
    expect(platform.pendingTimers).toBe(0);
  });
});
