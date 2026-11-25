import { describe, expect, test } from 'bun:test';
import { createBunPlatform } from './index.ts';

const platform = createBunPlatform();

describe('clock', () => {
  test('now follows the wall clock', () => {
    const before = Date.now();
    const read = platform.now();
    expect(read).toBeGreaterThanOrEqual(before);
    expect(read).toBeLessThanOrEqual(Date.now());
  });

  test('a timer fires once, and cancel stops it', async () => {
    let fired = 0;
    platform.setTimer(() => {
      fired += 1;
    }, 5);
    const cancelled = platform.setTimer(() => {
      fired += 100;
    }, 5);
    cancelled.cancel();
    await Bun.sleep(40);
    expect(fired).toBe(1);
  });
});
