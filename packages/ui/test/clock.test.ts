import { expect, test } from 'bun:test';
import { DEFAULT_CLOCK } from '../src/action.tsx';
import { createFakeClock } from './clock.ts';

test('the fake clock has the delays of the app by default', () => {
  const clock = createFakeClock();
  expect(clock.delay).toBe(DEFAULT_CLOCK.delay);
  expect(clock.minDuration).toBe(DEFAULT_CLOCK.minDuration);
});

test('isArmed tells whether a timer fires in that time, until it fires or is cleared', () => {
  const clock = createFakeClock();
  expect(clock.isArmed(100)).toBe(false);

  clock.setTimeout(() => {}, 100);
  expect(clock.isArmed(100)).toBe(true);
  expect(clock.isArmed(200)).toBe(false);

  clock.advance(40);
  expect(clock.isArmed(60)).toBe(true);
  clock.advance(60);
  expect(clock.isArmed(0)).toBe(false);

  clock.clearTimeout(clock.setTimeout(() => {}, 100));
  expect(clock.isArmed(100)).toBe(false);
});
